use std::collections::{BTreeMap, BTreeSet};
use std::sync::{LazyLock, OnceLock};

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use regex::Regex;
use utoipa::OpenApi as _;
use utoipa::openapi::path::Operation;
use utoipa::openapi::schema::{ArrayItems, Object, Ref, Schema, SchemaType, Type};
use utoipa::openapi::{Content, OpenApi, RefOr};

use super::modules::{CapabilityModule, EndpointRef, MODULES};
use super::openapi::ApiDoc;

const DIALECT_VERSION: &str = "ledger-contract-2";

const BASE_URL: &str = "http://127.0.0.1:9527/api/v1";

const LEGEND: &str = "类型: str/i64/f64/bool/obj; T[] 数组; 后缀? 可选; 字段值[类型,说明]; 扩展见 modules[].contract";

struct CachedContracts {
    core: serde_json::Value,
    slices: BTreeMap<&'static str, serde_json::Value>,
}

fn cached_contracts() -> &'static CachedContracts {
    static CONTRACTS: OnceLock<CachedContracts> = OnceLock::new();
    CONTRACTS.get_or_init(|| {
        let doc = ApiDoc::openapi();
        let core = project_core(&doc, MODULES);
        let slices = MODULES
            .iter()
            .filter(|module| module.slug != "core")
            .map(|module| (module.slug, project_module(&doc, module)))
            .collect();
        CachedContracts { core, slices }
    })
}

pub async fn contract_handler() -> impl IntoResponse {
    Json(&cached_contracts().core)
}

pub fn module_contract_handler(slug: &'static str) -> Response {
    match cached_contracts().slices.get(slug) {
        Some(value) => (StatusCode::OK, Json(value)).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

fn project_core(doc: &OpenApi, modules: &[CapabilityModule]) -> serde_json::Value {
    let core_module = modules.iter().find(|module| module.slug == "core");
    let core_endpoints = core_module
        .map(|module| collect_endpoints(doc, module.endpoints))
        .unwrap_or_default();

    let mut excluded_by_schema: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for module in modules.iter().filter(|module| module.slug != "core") {
        for ext in module.schema_field_extensions {
            excluded_by_schema
                .entry(ext.schema)
                .or_default()
                .extend(ext.fields.iter().copied());
        }
    }

    let mut schemas = serde_json::Map::new();
    if let Some(core) = core_module
        && let Some(components) = &doc.components
    {
        for schema_name in core.schemas {
            if let Some(schema) = components.schemas.get(*schema_name) {
                let excluded = excluded_by_schema.get(schema_name);
                schemas.insert(
                    (*schema_name).to_owned(),
                    schema_value_with_filter(schema, &components.schemas, |field| {
                        excluded.is_none_or(|set| !set.contains(field))
                    }),
                );
            }
        }
    }

    let directory: Vec<serde_json::Value> = modules
        .iter()
        .map(|module| {
            let mut entry = serde_json::Map::new();
            entry.insert("slug".into(), serde_json::json!(module.slug));
            entry.insert("title".into(), serde_json::json!(module.title));
            entry.insert("trigger".into(), serde_json::json!(module.trigger));
            entry.insert("knowledge".into(), serde_json::json!(module.knowledge_path));
            entry.insert("contract".into(), serde_json::json!(module.contract_path));
            if !module.requires.is_empty() {
                entry.insert("requires".into(), serde_json::json!(module.requires));
            }
            serde_json::Value::Object(entry)
        })
        .collect();

    serde_json::json!({
        "v": DIALECT_VERSION,
        "base": BASE_URL,
        "legend": LEGEND,
        "modules": directory,
        "endpoints": core_endpoints,
        "schemas": schemas,
    })
}

fn project_module(doc: &OpenApi, module: &CapabilityModule) -> serde_json::Value {
    let endpoints = collect_endpoints(doc, module.endpoints);

    let mut schemas = serde_json::Map::new();
    let mut schema_extensions = serde_json::Map::new();

    if let Some(components) = &doc.components {
        for schema_name in module.schemas {
            if let Some(schema) = components.schemas.get(*schema_name) {
                schemas.insert(
                    (*schema_name).to_owned(),
                    schema_value_with_filter(schema, &components.schemas, |_| true),
                );
            }
        }
        for ext in module.schema_field_extensions {
            if let Some(schema) = components.schemas.get(ext.schema) {
                let included: BTreeSet<&str> = ext.fields.iter().copied().collect();
                schema_extensions
                    .insert(ext.schema.to_owned(), schema_fields_only(schema, &included));
            }
        }
    }

    serde_json::json!({
        "v": DIALECT_VERSION,
        "module": module.slug,
        "requires": module.requires,
        "endpoints": endpoints,
        "schemas": schemas,
        "schema_extensions": schema_extensions,
    })
}

fn collect_endpoints(doc: &OpenApi, allowed: &[EndpointRef]) -> Vec<serde_json::Value> {
    let allowed_set: BTreeSet<(&str, &str)> = allowed.iter().map(|e| (e.method, e.path)).collect();
    doc.paths
        .paths
        .iter()
        .flat_map(|(path, item)| {
            [
                ("GET", item.get.as_ref()),
                ("PUT", item.put.as_ref()),
                ("POST", item.post.as_ref()),
                ("DELETE", item.delete.as_ref()),
            ]
            .into_iter()
            .filter_map(|(method, op)| {
                if !allowed_set.contains(&(method, path.as_str())) {
                    return None;
                }
                op.map(|op| endpoint_value(method, path, op))
            })
            .collect::<Vec<_>>()
        })
        .collect()
}

fn endpoint_value(method: &str, path: &str, op: &Operation) -> serde_json::Value {
    let mut endpoint = serde_json::Map::new();
    endpoint.insert("m".into(), serde_json::json!(method));
    endpoint.insert(
        "p".into(),
        serde_json::json!(path.strip_prefix("/api/v1").unwrap_or(path)),
    );
    endpoint.insert(
        "s".into(),
        serde_json::json!(strip_provenance(op.summary.as_deref().unwrap_or_default())),
    );
    endpoint.insert(
        "d".into(),
        serde_json::json!(
            strip_provenance(op.description.as_deref().unwrap_or_default()).unwrap_or_default()
        ),
    );
    if let Some(body) = op.request_body.as_ref().and_then(|body| match body {
        RefOr::T(body) => json_schema(body.content.get("application/json")),
        RefOr::Ref(_) => None,
    }) {
        endpoint.insert("body".into(), serde_json::json!(type_expr(body, false)));
    }
    let mut res = serde_json::Map::new();
    for (status, response) in op.responses.responses.iter() {
        let schema = match response {
            RefOr::T(response) => json_schema(response.content.get("application/json")),
            RefOr::Ref(_) => None,
        };
        res.insert(
            status.clone(),
            serde_json::json!(schema.map_or_else(|| "-".to_owned(), |s| type_expr(s, false))),
        );
    }
    endpoint.insert("res".into(), serde_json::Value::Object(res));
    serde_json::Value::Object(endpoint)
}

fn json_schema(content: Option<&RefOr<Content>>) -> Option<&RefOr<Schema>> {
    match content? {
        RefOr::T(c) => c.schema.as_ref(),
        RefOr::Ref(_) => None,
    }
}

fn schema_value_with_filter(
    schema: &RefOr<Schema>,
    components: &BTreeMap<String, RefOr<Schema>>,
    keep: impl Fn(&str) -> bool,
) -> serde_json::Value {
    match schema {
        RefOr::T(Schema::Object(object)) if object.enum_values.is_some() => {
            serde_json::json!(type_expr(schema, false))
        }
        RefOr::T(Schema::Object(object)) => {
            serde_json::Value::Object(schema_object_fields(object, keep))
        }
        RefOr::T(Schema::AllOf(all_of)) => {
            let mut merged = serde_json::Map::new();
            for item in &all_of.items {
                let resolved = match item {
                    RefOr::Ref(r) => components.get(&ref_name(r)).unwrap_or(item),
                    other => other,
                };
                if let RefOr::T(Schema::Object(object)) = resolved {
                    merged.extend(schema_object_fields(object, &keep));
                }
            }
            if merged.is_empty() {
                serde_json::json!(type_expr(schema, false))
            } else {
                serde_json::Value::Object(merged)
            }
        }
        other => serde_json::json!(type_expr(other, false)),
    }
}

fn schema_fields_only(schema: &RefOr<Schema>, included: &BTreeSet<&str>) -> serde_json::Value {
    match schema {
        RefOr::T(Schema::Object(object)) => {
            serde_json::Value::Object(schema_object_fields(object, |field| {
                included.contains(field)
            }))
        }
        _ => serde_json::Value::Object(serde_json::Map::new()),
    }
}

fn schema_object_fields(
    object: &Object,
    keep: impl Fn(&str) -> bool,
) -> serde_json::Map<String, serde_json::Value> {
    let mut fields = serde_json::Map::new();
    for (name, field) in object.properties.iter() {
        if !keep(name.as_str()) {
            continue;
        }
        let optional = !object.required.iter().any(|required| required == name);
        let mut key = name.clone();
        if optional {
            key.push('?');
        }
        let ty = type_expr(field, optional);
        let description = description_of(field)
            .and_then(strip_provenance)
            .filter(|d| !d.is_empty());
        fields.insert(
            key,
            description.map_or(serde_json::json!(ty), |d| serde_json::json!([ty, d])),
        );
    }
    fields
}

fn description_of(schema: &RefOr<Schema>) -> Option<&str> {
    match schema {
        RefOr::Ref(r) => (!r.description.is_empty()).then_some(r.description.as_str()),
        RefOr::T(Schema::Object(o)) => o.description.as_deref(),
        RefOr::T(Schema::Array(a)) => a.description.as_deref(),
        RefOr::T(Schema::OneOf(o)) => o.items.iter().find_map(description_of),
        RefOr::T(Schema::AnyOf(a)) => a.items.iter().find_map(description_of),
        RefOr::T(Schema::AllOf(a)) => a.items.iter().find_map(description_of),
        _ => None,
    }
}

fn type_expr(schema: &RefOr<Schema>, optional: bool) -> String {
    let expr = match schema {
        RefOr::Ref(r) => ref_name(r),
        RefOr::T(s) => schema_expr(s),
    };
    if optional && !expr.ends_with('?') {
        format!("{expr}?")
    } else {
        expr
    }
}

fn schema_expr(schema: &Schema) -> String {
    match schema {
        Schema::Array(array) => format!("{}[]", array_items_expr(&array.items)),
        Schema::OneOf(o) => composite_expr(&o.items),
        Schema::AnyOf(a) => composite_expr(&a.items),
        Schema::AllOf(a) => composite_expr(&a.items),
        Schema::Object(object) => object_expr(object),
        _ => "obj".to_owned(),
    }
}

fn array_items_expr(items: &ArrayItems) -> String {
    match items {
        ArrayItems::RefOrSchema(schema) => type_expr(schema, false),
        ArrayItems::False => "obj".to_owned(),
    }
}

fn object_expr(object: &Object) -> String {
    if let Some(values) = &object.enum_values {
        return values
            .iter()
            .map(|v| v.as_str().unwrap_or_default())
            .collect::<Vec<_>>()
            .join("|");
    }
    let (base, nullable) = match &object.schema_type {
        SchemaType::Type(ty) => (Some(ty), false),
        SchemaType::Array(types) => (
            types.iter().find(|ty| **ty != Type::Null),
            types.contains(&Type::Null),
        ),
        SchemaType::AnyValue => (None, false),
    };
    let name = base.map(type_name).unwrap_or("obj");
    if nullable {
        format!("{name}?")
    } else {
        name.to_owned()
    }
}

fn composite_expr(items: &[RefOr<Schema>]) -> String {
    let mut nullable = false;
    let mut parts = Vec::new();
    for item in items {
        match item {
            RefOr::T(Schema::Object(object)) if matches!(&object.schema_type, SchemaType::Type(ty) if *ty == Type::Null) =>
            {
                nullable = true;
            }
            other => parts.push(type_expr(other, false)),
        }
    }
    let joined = parts.join("|");
    if nullable && !joined.ends_with('?') {
        format!("{joined}?")
    } else {
        joined
    }
}

fn type_name(ty: &Type) -> &'static str {
    match ty {
        Type::Object => "obj",
        Type::String => "str",
        Type::Integer => "i64",
        Type::Number => "f64",
        Type::Boolean => "bool",
        Type::Array | Type::Null => "obj",
    }
}

fn ref_name(r: &Ref) -> String {
    r.ref_location
        .rsplit('/')
        .next()
        .unwrap_or(&r.ref_location)
        .to_owned()
}

fn static_regex(pattern: &'static str) -> Regex {
    #[allow(clippy::expect_used)]
    Regex::new(pattern).expect("静态正则字面量有效")
}

fn strip_provenance(text: &str) -> Option<String> {
    if text.is_empty() {
        return None;
    }
    static ISSUE_SPEC_REF: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r#"\s*[/·、,，]?\s*(?:issue|spec)\s*#\d+(?:\s*二期)?"#));
    static ADR_REF: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r#"\s*[/·、,，]?\s*ADR-\d+(?:\s*决策\s*[\d/]+)?"#));
    static BARE_HASH_REF: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r"\s*[/·、]\s*#\d+|#\d+"));
    static NEWLINE_TRIM: LazyLock<Regex> = LazyLock::new(|| static_regex(r" ?\n ?"));
    static SPACES: LazyLock<Regex> = LazyLock::new(|| static_regex(r"[ \t]+"));
    static EMPTY_PAREN: LazyLock<Regex> = LazyLock::new(|| static_regex(r"[（(][）)]"));
    static PUNCT_BEFORE_PAREN: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r"[，、；]\s*([）)])"));
    static PUNCT_AFTER_PAREN_OPEN: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r"([（(])[，、；:：]"));
    static SPACE_BEFORE_PUNCT: LazyLock<Regex> =
        LazyLock::new(|| static_regex(r"[ \t]+([，、；：）)])"));

    let mut text = ISSUE_SPEC_REF.replace_all(text, "").into_owned();
    text = ADR_REF.replace_all(&text, "").into_owned();
    text = BARE_HASH_REF.replace_all(&text, "").into_owned();
    text = NEWLINE_TRIM.replace_all(&text, "\n").into_owned();
    text = SPACES.replace_all(&text, " ").into_owned();
    for _ in 0..4 {
        let before = text.clone();
        text = EMPTY_PAREN.replace_all(&text, "").into_owned();
        text = PUNCT_BEFORE_PAREN.replace_all(&text, "$1").into_owned();
        text = PUNCT_AFTER_PAREN_OPEN.replace_all(&text, "$1").into_owned();
        text = SPACE_BEFORE_PUNCT.replace_all(&text, "$1").into_owned();
        if text == before {
            break;
        }
    }
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_core_strips_extension_fields_owned_by_non_core_modules() {
        let doc = ApiDoc::openapi();
        let core = project_core(&doc, MODULES);
        assert!(
            core["schemas"]["TransactionInput"]
                .get("funding?")
                .is_none()
        );
        assert!(
            core["schemas"]["Account"]
                .get("credit_limit_cents?")
                .is_none()
        );

        let mut without_orders_ext = MODULES.to_vec();
        without_orders_ext[1].schema_field_extensions = &[];
        let leaked = project_core(&doc, &without_orders_ext);
        assert!(
            leaked["schemas"]["TransactionInput"]
                .get("funding?")
                .is_some(),
            "移除 orders 扩展声明后 funding? 会回到 core，证明剔除由注册表驱动"
        );
    }

    #[test]
    fn module_contract_handler_returns_404_for_unknown_slug() {
        let response = module_contract_handler("nonexistent");
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
