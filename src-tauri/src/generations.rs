// SPDX-License-Identifier: AGPL-3.0-or-later
use std::{collections::HashMap, future::Future, sync::Mutex};
use tauri::ipc::Channel;
use tokio::sync::oneshot;

#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(tag = "stage", rename_all = "snake_case")]
pub enum Progress {
    Ready,
    VertexWait {
        seconds: u32,
        pvp: bool,
    },
    Planning,
    Writing {
        chapter: usize,
        end: usize,
    },
    Saved {
        book_id: u64,
        chapter: usize,
    },
    Comments {
        chapter: usize,
        round: u8,
    },
    Request {
        role: String,
        model: String,
        body: String,
    },
    Response {
        status: u16,
        raw: String,
        text: String,
        media_bytes: Option<usize>,
    },
}

// 通道随当前任务的 future 一起切换。共享的 LlmClient 不持有任何任务的报文或通道。
tokio::task_local! {
    static REPORT: Channel<Progress>;
}

pub fn tracing() -> bool {
    REPORT.try_with(|_| ()).is_ok()
}

pub fn report(event: Progress) {
    let _ = REPORT.try_with(|channel| channel.send(event));
}

// 每个请求独占一个 IPC 进度通道。只在登记、停止、注销时持锁。
#[derive(Default)]
pub struct Generations {
    active: Mutex<HashMap<u32, Option<oneshot::Sender<()>>>>,
}

struct Registration<'a>(&'a Generations, u32);

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.0.active.lock().unwrap().remove(&self.1);
    }
}

impl Generations {
    pub async fn run<T>(
        &self,
        progress: &Channel<Progress>,
        work: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let id = progress.id();
        let (stop, stopped) = oneshot::channel();
        {
            let mut active = self.active.lock().unwrap();
            if active.contains_key(&id) {
                return Err("任务已在进行中".into());
            }
            active.insert(id, Some(stop));
        }
        let _registration = Registration(self, id);
        progress.send(Progress::Ready).map_err(|e| e.to_string())?;
        // 取消会丢弃整个请求 future，包括当前 HTTP 等待和剩余轮次。
        // 章节的同步落盘没有 await，不会在一次提交中途被打断。
        tokio::select! {
            biased;
            _ = stopped => Err("GENERATION_STOPPED".into()),
            result = REPORT.scope(progress.clone(), work) => result,
        }
    }

    pub fn stop(&self, id: u32) {
        let stop = self
            .active
            .lock()
            .unwrap()
            .get_mut(&id)
            .and_then(Option::take);
        if let Some(stop) = stop {
            let _ = stop.send(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stopping_one_request_leaves_the_other_running() {
        let jobs = Generations::default();
        let first = Channel::new(|_| Ok(()));
        let second = Channel::new(|_| Ok(()));
        let (finish, wait) = oneshot::channel();
        let (stopped, completed, ()) = tokio::join!(
            biased;
            jobs.run::<()>(&first, std::future::pending()),
            jobs.run(&second, async { Ok(wait.await.unwrap()) }),
            async {
                assert_eq!(jobs.active.lock().unwrap().len(), 2);
                assert!(jobs.run(&first, async { Ok(()) }).await.is_err());
                jobs.stop(first.id());
                jobs.stop(first.id());
                finish.send(42).unwrap();
            }
        );
        assert_eq!(stopped.unwrap_err(), "GENERATION_STOPPED");
        assert_eq!(completed.unwrap(), 42);
        assert!(jobs.active.lock().unwrap().is_empty());
        assert!(jobs.run(&first, async { Ok(()) }).await.is_ok());
    }
}
