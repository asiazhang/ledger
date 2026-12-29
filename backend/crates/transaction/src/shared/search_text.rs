fn polyphone_initial(prev: Option<char>, ch: char) -> Option<char> {
    match ch {
        '行' if prev == Some('银') => Some('h'),
        _ => None,
    }
}

pub fn pinyin_initials(text: &str) -> String {
    use pinyin::ToPinyin;
    let mut out = String::with_capacity(text.len());
    let mut prev: Option<char> = None;
    for ch in text.chars() {
        if let Some(first) = polyphone_initial(prev, ch) {
            out.push(first);
        } else if let Some(py) = ch.to_pinyin() {
            if let Some(first) = py.plain().chars().next() {
                out.push(first.to_ascii_lowercase());
            }
        } else if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        }
        prev = Some(ch);
    }
    out
}

pub fn pinyin_initial_groups(text: &str) -> Vec<String> {
    use pinyin::ToPinyinMulti;
    let mut out = Vec::with_capacity(text.chars().count());
    for ch in text.chars() {
        if let Some(multi) = ch.to_pinyin_multi() {
            let mut group = String::new();
            for py in multi {
                if let Some(first) = py.plain().chars().next() {
                    let c = first.to_ascii_lowercase();
                    if !group.contains(c) {
                        group.push(c);
                    }
                }
            }
            if !group.is_empty() {
                out.push(group);
            }
        } else if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase().to_string());
        }
    }
    out
}

pub fn is_subsequence(pattern: &str, target: &str) -> bool {
    let target_lower = target.to_lowercase();
    let mut target_chars = target_lower.chars();
    pattern
        .to_lowercase()
        .chars()
        .all(|p| target_chars.any(|t| t == p))
}

pub fn is_subsequence_in_groups(pattern: &str, groups: &[String]) -> bool {
    let mut group_iter = groups.iter();
    pattern
        .to_lowercase()
        .chars()
        .all(|p| group_iter.any(|candidates| candidates.contains(p)))
}

pub fn term_matches_text(term: &str, text: &str) -> bool {
    text.to_lowercase().contains(&term.to_lowercase())
        || is_subsequence_in_groups(term, &pinyin_initial_groups(text))
}

pub fn term_matches(
    term: &str,
    note: Option<&str>,
    account_name: &str,
    merchant_name: Option<&str>,
) -> bool {
    note.is_some_and(|n| term_matches_text(term, n))
        || term_matches_text(term, account_name)
        || merchant_name.is_some_and(|m| term_matches_text(term, m))
}

pub fn split_terms(query: &str) -> Vec<String> {
    query.split_whitespace().map(str::to_string).collect()
}
