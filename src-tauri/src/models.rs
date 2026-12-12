// SPDX-License-Identifier: AGPL-3.0-or-later
// 本项目基于 AGPL-3.0 开源分发，有 GPT、DeepSeek 参与。

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BookSource {
    Shelf,
    Imported,
}

impl Default for BookSource {
    fn default() -> Self {
        Self::Shelf
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChapterRevision {
    pub chapter_index: usize,
    pub saved_at: i64,
    pub chapter: Chapter,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Chapter {
    pub title: String,
    pub paragraphs: Vec<String>,
    #[serde(default)]
    pub afterword: String,
    #[serde(default)]
    pub outline: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

// Numeric seeds preserve the avatar IDs in existing profiles, books and backups.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Avatar {
    Seed(u32),
    Pattern {
        formula: String,
        ink: String,
        background: String,
    },
}

impl Avatar {
    fn valid(&self) -> bool {
        match self {
            Self::Seed(_) => true,
            Self::Pattern {
                formula,
                ink,
                background,
            } => {
                let color = |s: &str| {
                    s.len() == 7
                        && s.starts_with('#')
                        && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
                };
                !formula.trim().is_empty()
                    && formula.chars().count() <= 160
                    && color(ink)
                    && color(background)
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Persona {
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub role: String,
    pub style: String,
    #[serde(default)]
    pub personality: String,
    #[serde(default)]
    pub preference: String,
    pub avatar: Avatar,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReaderPersona {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub avatar: Avatar,
    pub personality: String,
    pub focus: String,
    #[serde(default)]
    pub primary_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Personas {
    pub editor: Persona,
    pub author: Persona,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readers: Vec<ReaderPersona>,
}

impl Default for Personas {
    fn default() -> Self {
        #[derive(Deserialize)]
        struct Presets {
            editors: Vec<Persona>,
            authors: Vec<Persona>,
        }
        let presets: Presets =
            serde_json::from_str(include_str!("../../src/data/creativePersonas.json"))
                .expect("invalid creative presets");
        Self {
            editor: presets.editors[2].clone(),
            author: presets.authors[0].clone(),
            readers: Vec::new(),
        }
    }
}

pub fn tag_categories() -> &'static std::collections::BTreeMap<String, Vec<String>> {
    static TAGS: std::sync::OnceLock<std::collections::BTreeMap<String, Vec<String>>> =
        std::sync::OnceLock::new();
    TAGS.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/data/tags.json")).expect("invalid tag categories")
    })
}

// 旧存档只补缺失的偏好，内置角色按 ID 对齐，用户自建角色稳定映射到一组三类偏好。
fn load_wanderers<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<ReaderPersona>, D::Error> {
    let mut readers = Vec::<ReaderPersona>::deserialize(d)?;
    if readers.iter().any(|p| p.primary_tags.is_empty()) {
        let defaults = PersonaLibrary::default().wanderers;
        for reader in readers.iter_mut().filter(|p| p.primary_tags.is_empty()) {
            let preset = defaults
                .iter()
                .find(|p| p.id == reader.id)
                .unwrap_or_else(|| {
                    let index = reader
                        .id
                        .bytes()
                        .fold(0usize, |n, b| (n * 31 + b as usize) % defaults.len());
                    &defaults[index]
                });
            reader.primary_tags.clone_from(&preset.primary_tags);
        }
    }
    Ok(readers)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct PersonaLibrary {
    pub editors: Vec<Persona>,
    pub authors: Vec<Persona>,
    #[serde(deserialize_with = "load_wanderers")]
    pub wanderers: Vec<ReaderPersona>,
}

impl Default for PersonaLibrary {
    fn default() -> Self {
        #[derive(Deserialize)]
        struct Creative {
            editors: Vec<Persona>,
            authors: Vec<Persona>,
        }
        let c: Creative = serde_json::from_str(include_str!("../../src/data/creativePersonas.json"))
            .expect("invalid creative presets");
        Self {
            editors: c.editors,
            authors: c.authors,
            wanderers: serde_json::from_str(include_str!("../../src/data/wanderingReaders.json"))
                .expect("invalid wandering readers"),
        }
    }
}

impl PersonaLibrary {
    pub fn validate(&self) -> Result<(), String> {
        for group in [&self.editors, &self.authors] {
            let mut names = std::collections::HashSet::new();
            if group.is_empty()
                || group.iter().any(|p| {
                    p.name.trim().is_empty() || !names.insert(p.name.trim()) || !p.avatar.valid()
                })
            {
                return Err("每一项至少需要一个角色，同类角色名称不可为空或重复".into());
            }
            if !group.iter().any(|p| p.enabled) {
                return Err("请至少开启一位主编和一位作者。".into());
            }
        }
        let mut names = std::collections::HashSet::new();
        let mut ids = std::collections::HashSet::new();
        if self.wanderers.is_empty()
            || self.wanderers.iter().any(|p| {
                p.name.trim().is_empty()
                    || p.id.trim().is_empty()
                    || !ids.insert(&p.id)
                    || !names.insert(p.name.trim())
                    || !p.avatar.valid()
            })
        {
            return Err("游荡读者至少需要一位，名称和 ID 不可为空或重复".into());
        }
        if self.wanderers.iter().any(|p| {
            p.primary_tags.len() != 3
                || p.primary_tags
                    .iter()
                    .collect::<std::collections::HashSet<_>>()
                    .len()
                    != 3
                || p.primary_tags
                    .iter()
                    .any(|tag| !tag_categories().contains_key(tag))
        }) {
            return Err("每位游荡读者需要三个不同的一级标签".into());
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookComment {
    pub id: String,
    pub book_id: u64,
    pub chapter_index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    pub author_name: String,
    pub author_avatar: Avatar,
    pub text: String,
    #[serde(default)]
    pub quote: Option<String>,
    #[serde(default)]
    pub start: Option<usize>,
    #[serde(default)]
    pub end: Option<usize>,
    #[serde(default)]
    pub likes: u32,
    #[serde(default)]
    pub is_user: bool,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TtsAudioEntry {
    #[serde(default)]
    pub voice_key: String,
    #[serde(default)]
    pub language: Language,
    pub chapter_index: usize,
    pub mime_type: String,
    pub base64_data: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
pub enum NovelLength {
    #[default]
    #[serde(rename = "短篇")]
    Short,
    #[serde(rename = "中篇")]
    Medium,
    #[serde(rename = "长篇")]
    Long,
    #[serde(rename = "无限流")]
    Infinite,
}

impl NovelLength {
    pub const ALL: [Self; 4] = [Self::Short, Self::Medium, Self::Long, Self::Infinite];

    pub fn volumes(self) -> Option<usize> {
        match self {
            Self::Short => Some(1),
            Self::Medium => Some(2),
            Self::Long => Some(3),
            Self::Infinite => None,
        }
    }

    pub fn instruction(self) -> &'static str {
        match self {
            Self::Short => "short",
            Self::Medium => "medium",
            Self::Long => "long",
            Self::Infinite => "infinite",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NovelSeed {
    pub title: String,
    #[serde(default)]
    pub length: NovelLength,
    pub tags: Vec<String>,
    #[serde(default)]
    pub world_book_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub specified_characters: Vec<CharacterCard>,
    pub summary: String,
    pub protagonist: String,
    pub opening_title: String,
    pub author: Persona,
    pub editor: Persona,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChapterPlan {
    pub chapter: usize,
    pub title: String,
    pub outline: String,
    #[serde(default)]
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Secret {
    pub reveal_chapter: usize,
    pub truth: String,
    #[serde(default)]
    pub markers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct NovelPlan {
    // 大事件按卷序排列。有限篇幅预先列齐，volumes 仅保存已细化的卷。
    pub outline: Vec<MajorEvent>,
    pub volumes: Vec<Volume>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MajorEvent {
    pub title: String,
    pub opening: String,
    pub mainline: String,
    pub decision: String,
    pub ending: String,
    pub arcs: Vec<CharacterArc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CharacterArc {
    pub name: String,
    pub change: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CharacterCard {
    pub name: String,
    pub personality: String,
    pub examples: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedCharacter {
    pub id: String,
    pub enabled: bool,
    #[serde(default)]
    pub source: String,
    #[serde(flatten)]
    pub card: CharacterCard,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CastMember {
    pub name: String,
    pub role: String,
    // 卷末去向仅用于主编跨卷接续。
    pub outcome: String,
    pub personality: String,
    // 按节分组，每条依次为对方姓名、对方台词、本人回应。
    pub examples: Vec<Vec<[String; 3]>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Volume {
    pub cast: Vec<CastMember>,
    pub sections: Vec<Section>,
    pub secrets: Vec<Secret>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Section {
    pub title: String,
    pub event: String,
    pub states: std::collections::BTreeMap<String, String>,
    pub stories: Vec<Story>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Story {
    pub summary: String,
    pub chapters: Vec<ChapterPlan>,
}

impl Section {
    pub fn chapters(&self) -> impl DoubleEndedIterator<Item = &ChapterPlan> {
        self.stories.iter().flat_map(|story| &story.chapters)
    }
}

impl NovelPlan {
    pub fn sections(&self) -> impl Iterator<Item = &Section> {
        self.volumes.iter().flat_map(|v| &v.sections)
    }
    pub fn chapters(&self) -> impl Iterator<Item = &ChapterPlan> {
        self.sections().flat_map(Section::chapters)
    }
    pub fn secrets(&self) -> impl Iterator<Item = &Secret> {
        self.volumes.iter().flat_map(|v| &v.secrets)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OpeningCharacter {
    #[serde(flatten)]
    pub card: CharacterCard,
    pub state: String,
    pub goal: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct OpeningCast {
    pub protagonist: OpeningCharacter,
    pub supporting: [OpeningCharacter; 2],
}

impl OpeningCast {
    pub fn members(&self) -> impl Iterator<Item = &OpeningCharacter> {
        std::iter::once(&self.protagonist).chain(&self.supporting)
    }

    pub fn validate(&self) -> Result<(), String> {
        let mut names = std::collections::HashSet::new();
        if self.members().any(|c| {
            !names.insert(c.card.name.trim())
                || c.card.name != c.card.name.trim()
                || c.card.name.contains(['：', ':', '\n', '\r'])
                || [&c.card.name, &c.card.personality, &c.state, &c.goal]
                    .iter()
                    .any(|s| s.trim().is_empty())
        }) {
            return Err("首章需要一位主角和两位配角的完整人设，姓名不能重复".into());
        }
        let mut seen = std::collections::HashSet::new();
        for character in self.members() {
            let card = &character.card;
            let mut others = names.clone();
            others.remove(card.name.as_str());
            for example in &card.examples {
                let mut lines = example.lines();
                let (other, line) = opening_line(lines.next())?;
                let (speaker, reply) = opening_line(lines.next())?;
                if lines.next().is_some()
                    || speaker != card.name
                    || !others.remove(other)
                    || seen.contains(&(reply, line))
                    || !seen.insert((line, reply))
                {
                    return Err(OPENING_DIALOGUE_ERROR.into());
                }
            }
            if !others.is_empty() {
                return Err(OPENING_DIALOGUE_ERROR.into());
            }
        }
        Ok(())
    }
}

const OPENING_DIALOGUE_ERROR: &str =
    "每张首章角色卡需与另外两人各对话一次，每条两行，对方先说、本人回应，六条对话不能重复";

fn opening_line(line: Option<&str>) -> Result<(&str, &str), String> {
    line.and_then(|s| s.split_once(['：', ':']))
        .map(|(name, text)| (name.trim(), text.trim()))
        .filter(|(_, text)| !text.is_empty())
        .ok_or_else(|| OPENING_DIALOGUE_ERROR.into())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CustomDetails {
    pub supporting: Vec<String>,
    pub free_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NovelInfo {
    #[serde(flatten)]
    pub seed: NovelSeed,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<CustomDetails>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opening_cast: Option<OpeningCast>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<NovelPlan>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub notes: String,
}

impl NovelInfo {
    // 未填书名时只给书架一个显示名，作品信息仍保留原值。
    pub fn display_title(&self) -> &str {
        if self.custom.is_some() && self.seed.title.trim().is_empty() {
            return self
                .seed
                .tags
                .first()
                .map(String::as_str)
                .unwrap_or_default();
        }
        &self.seed.title
    }
}

impl Book {
    pub fn is_custom(&self) -> bool {
        self.novel_info
            .as_ref()
            .is_some_and(|info| info.custom.is_some())
    }

    pub fn information(&self) -> NovelInfo {
        self.novel_info.clone().unwrap_or_else(|| {
            let mut author = self.personas.author.clone();
            author.name = self.author.clone();
            NovelInfo {
                seed: NovelSeed {
                    title: self.title.clone(),
                    length: NovelLength::default(),
                    tags: vec![self.genre.clone()],
                    world_book_ids: vec![],
                    specified_characters: vec![],
                    summary: self.intro.clone(),
                    protagonist: String::new(),
                    opening_title: self
                        .chapters
                        .first()
                        .map(|c| c.title.clone())
                        .unwrap_or_default(),
                    author,
                    editor: self.personas.editor.clone(),
                },
                custom: None,
                opening_cast: None,
                plan: None,
                notes: String::new(),
            }
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Book {
    pub id: u64,
    pub title: String,
    pub author: String,
    pub genre: String,
    pub rating: f64,
    pub words: String,
    pub complete: bool,
    pub avatar: Avatar,
    pub intro: String,
    #[serde(default)]
    pub source: BookSource,
    #[serde(default)]
    pub subscribed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub novel_info: Option<NovelInfo>,
    #[serde(default)]
    pub chapters: Vec<Chapter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub revisions: Vec<ChapterRevision>,
    #[serde(default)]
    pub personas: Personas,
    #[serde(default)]
    pub comments: Vec<BookComment>,
    #[serde(default)]
    pub comments_enabled: bool,
    #[serde(default)]
    pub cover_base64: Option<String>,
    #[serde(default)]
    pub tts_files: Vec<TtsAudioEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserProfile {
    pub name: String,
    pub bio: String,
    pub avatar: Avatar,
    #[serde(default)]
    pub preferences: String,
    #[serde(default)]
    pub taboos: String,
    pub custom_editor: Persona,
    pub custom_author: Persona,
}

impl Default for UserProfile {
    fn default() -> Self {
        let personas = Personas::default();
        Self {
            name: "柿子同学".to_string(),
            bio: "晴时读书，雨时听风。".to_string(),
            avatar: Avatar::Seed(0),
            preferences: String::new(),
            taboos: String::new(),
            custom_editor: personas.editor,
            custom_author: personas.author,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ApiProviderKind {
    OpenAiCompatible,
    Gemini,
    Anthropic,
    VertexAi,
}

impl Default for ApiProviderKind {
    fn default() -> Self {
        Self::OpenAiCompatible
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiEndpointConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: ApiProviderKind,
    pub base_url: String,
    pub api_key: String,
    pub default_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VertexServiceAccount {
    pub project_id: String,
    pub client_email: String,
    pub private_key: String,
    #[serde(default = "default_token_uri")]
    pub token_uri: String,
    #[serde(default = "default_vertex_location")]
    pub location: String,
}

fn default_token_uri() -> String {
    "https://oauth2.googleapis.com/token".to_string()
}

fn default_vertex_location() -> String {
    "global".to_string()
}

// 旧存档和完整备份的 vertex_account 是单个对象或 null。
fn deserialize_vertex_accounts<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Vec<VertexServiceAccount>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Accounts {
        Many(Vec<VertexServiceAccount>),
        Legacy(Option<VertexServiceAccount>),
    }
    Ok(match Accounts::deserialize(deserializer)? {
        Accounts::Many(accounts) => accounts,
        Accounts::Legacy(account) => account.into_iter().collect(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PromptBlock {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub role: String,
    pub content: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RoleAssignment {
    #[serde(default)]
    pub api_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub prompts: Vec<PromptBlock>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub presets: Vec<MessagePreset>,
    // prompts 是当前参与生成的独立副本，切换选项时保留本分工的手动编辑。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_preset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft_prompts: Option<Vec<PromptBlock>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessagePreset {
    #[serde(default)]
    pub imported: bool,
    pub name: String,
    pub prompts: Vec<PromptBlock>,
}

pub const MODEL_ROLES: [&str; 8] = [
    "default",
    "fast",
    "editor",
    "author",
    "reader",
    "translator",
    "image",
    "tts",
];

#[derive(Deserialize)]
struct WritingPrompt {
    system: Vec<String>,
    user: Vec<String>,
}

impl WritingPrompt {
    fn blocks(self) -> Vec<PromptBlock> {
        [("system", self.system), ("user", self.user)]
            .into_iter()
            .map(|(role, lines)| PromptBlock {
                name: String::new(),
                role: role.into(),
                content: lines.join("\n"),
                enabled: true,
            })
            .collect()
    }
}

fn writing_prompts() -> HashMap<String, Vec<PromptBlock>> {
    let templates: HashMap<String, WritingPrompt> =
        serde_json::from_str(include_str!("../../src/data/writingPrompts.json"))
            .expect("invalid built-in writing prompts");
    templates
        .into_iter()
        .map(|(key, template)| (key, template.blocks()))
        .collect()
}

pub fn default_role_assignments() -> HashMap<String, RoleAssignment> {
    let mut map = HashMap::new();
    for (key, prompts) in writing_prompts() {
        map.insert(
            key,
            RoleAssignment {
                prompts,
                ..RoleAssignment::default()
            },
        );
    }
    map.insert(
        "default".to_string(),
        RoleAssignment {
            prompts: vec![PromptBlock {
                name: String::new(),
                role: "system".to_string(),
                content: "你是柿子小说平台的默认 AI 助手。请严格尊重读者偏好：{{preferences}}；严格避开雷区：{{taboos}}。".to_string(),
                enabled: true,
            }],
            ..RoleAssignment::default()
        },
    );
    for key in ["image", "tts"] {
        map.insert(key.to_string(), RoleAssignment::default());
    }
    map
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MediaConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub voice: String,
    pub options: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MediaSettings {
    pub image: String,
    pub tts: String,
    pub profiles: HashMap<String, MediaConfig>,
}

impl MediaSettings {
    pub fn profile(&self, kind: &str) -> Option<&MediaConfig> {
        let key = if kind == "image" {
            &self.image
        } else {
            &self.tts
        };
        self.profiles.get(&format!("{kind}:{key}"))
    }
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ReasoningLevel {
    Off,
    Low,
    Medium,
    High,
    XHigh,
    Max,
    #[default]
    #[serde(other)]
    Auto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorldBook {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub entries: Vec<WorldEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorldEntry {
    pub name: String,
    pub content: String,
    pub enabled: bool,
    pub constant: bool,
    pub keys: Vec<String>,
    pub secondary: Vec<String>,
    pub logic: u8,
    pub case_sensitive: bool,
    pub scan_depth: usize,
    pub position: u8,
    pub depth: usize,
    pub order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct VertexRetry {
    pub rotate: bool,
    pub pvp: bool,
    pub wait_seconds: u32,
}

impl Default for VertexRetry {
    fn default() -> Self {
        Self {
            rotate: true,
            pvp: false,
            wait_seconds: 60,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default)]
    pub prompt_presets: Vec<MessagePreset>,
    #[serde(default)]
    pub world_books: Vec<WorldBook>,
    #[serde(default)]
    pub character_cards: Vec<SavedCharacter>,
    #[serde(default)]
    pub reasoning_levels: HashMap<String, ReasoningLevel>,
    #[serde(default)]
    pub media: MediaSettings,
    #[serde(default)]
    pub library: PersonaLibrary,
    #[serde(default)]
    pub instructions: HashMap<String, String>,
    #[serde(default)]
    pub language: Language,
    #[serde(default)]
    pub endpoints: Vec<ApiEndpointConfig>,
    #[serde(
        default,
        alias = "vertex_account",
        deserialize_with = "deserialize_vertex_accounts"
    )]
    pub vertex_accounts: Vec<VertexServiceAccount>,
    #[serde(default)]
    pub vertex_model: String,
    #[serde(default)]
    pub vertex_retry: VertexRetry,
    #[serde(default = "default_role_assignments")]
    pub roles: HashMap<String, RoleAssignment>,
    #[serde(default)]
    pub logging_enabled: bool,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub enum Language {
    #[serde(rename = "zh-TW", alias = "zh-Hant")]
    TraditionalChinese,
    #[serde(rename = "en-US", alias = "en")]
    English,
    #[serde(rename = "ru-RU", alias = "ru")]
    Russian,
    #[serde(rename = "fr-FR", alias = "fr")]
    French,
    #[serde(rename = "de-DE", alias = "de")]
    German,
    #[serde(rename = "ja-JP", alias = "ja")]
    Japanese,
    #[default]
    #[serde(rename = "zh-CN", other)]
    Chinese,
}

impl Language {
    pub fn code(self) -> &'static str {
        match self {
            Self::Chinese => "zh-CN",
            Self::TraditionalChinese => "zh-TW",
            Self::English => "en-US",
            Self::Russian => "ru-RU",
            Self::French => "fr-FR",
            Self::German => "de-DE",
            Self::Japanese => "ja-JP",
        }
    }

    pub fn prompt_name(self) -> &'static str {
        match self {
            Self::Chinese => "中文",
            Self::TraditionalChinese => "繁體中文",
            Self::English => "英语",
            Self::Russian => "俄语",
            Self::French => "法语",
            Self::German => "德语",
            Self::Japanese => "日语",
        }
    }
}

impl AppSettings {
    // 内置消息跟随应用更新。手动编辑会标记为 custom，具名预设也保留自己的副本。
    pub fn refresh_writing_defaults(&mut self) {
        for (key, prompts) in writing_prompts() {
            if let Some(role) = self.roles.get_mut(&key) {
                if matches!(key.as_str(), "editor" | "author")
                    && matches!(role.active_preset.as_deref(), None | Some("default"))
                    && role.presets.is_empty()
                {
                    role.prompts = prompts;
                }
            }
        }
    }

    pub fn instruction(&self, key: &str) -> &str {
        static DEFAULTS: std::sync::LazyLock<HashMap<String, String>> =
            std::sync::LazyLock::new(|| {
                serde_json::from_str(include_str!("../../src/data/taskPrompts.json"))
                    .expect("invalid task prompts")
            });
        self.instructions
            .get(key)
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| &DEFAULTS[key])
    }
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            world_books: vec![],
            prompt_presets: vec![],
            character_cards: vec![],
            reasoning_levels: HashMap::new(),
            media: MediaSettings::default(),
            library: PersonaLibrary::default(),
            instructions: HashMap::new(),
            language: Language::default(),
            endpoints: vec![ApiEndpointConfig {
                id: "openai-default".to_string(),
                name: "默认 OpenAI 兼容接口".to_string(),
                kind: ApiProviderKind::OpenAiCompatible,
                base_url: "https://api.openai.com/v1".to_string(),
                api_key: String::new(),
                default_model: "gpt-4o-mini".to_string(),
            }],
            vertex_accounts: vec![],
            vertex_model: String::new(),
            vertex_retry: VertexRetry::default(),
            roles: default_role_assignments(),
            logging_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextVersion {
    pub id: String,
    pub chapter: usize,
    pub saved_at: u64,
    pub kind: TextKind,
    pub detail: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextKind {
    Regex,
    Polish,
    Translate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplacementRule {
    pub id: String,
    pub enabled: bool,
    pub pattern: String,
    pub replacement: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookEdits {
    pub rules: Vec<ReplacementRule>,
    pub versions: Vec<TextVersion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedState {
    #[serde(default)]
    pub edits: HashMap<u64, BookEdits>,
    #[serde(default)]
    pub profile: UserProfile,
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub shelf_books: Vec<Book>,
    #[serde(default)]
    pub discoveries: Vec<NovelSeed>,
    #[serde(default)]
    pub extra_json: serde_json::Value,
}

impl Default for PersistedState {
    fn default() -> Self {
        Self {
            profile: UserProfile::default(),
            settings: AppSettings::default(),
            edits: HashMap::new(),
            shelf_books: Vec::new(),
            discoveries: Vec::new(),
            extra_json: serde_json::json!({}),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogEntry {
    pub timestamp: String,
    pub level: String,
    pub category: String,
    pub message: String,
}
