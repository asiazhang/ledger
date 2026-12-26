pub const AI_PROMPT: &str = include_str!("../../../prompts/ledger-api.md");
pub const API_TOKEN_PLACEHOLDER: &str = "{{API_TOKEN}}";

pub fn assemble_ai_prompt(token: &str) -> String {
    AI_PROMPT.replace(API_TOKEN_PLACEHOLDER, token)
}
