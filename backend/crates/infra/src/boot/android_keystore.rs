use std::sync::OnceLock;

use jni::objects::{Global, JByteArray, JClass, JObject, JString, JValue};
use jni::{Env, JavaVM, jni_sig, jni_str};

use crate::error::{AppError, Result};

const BRIDGE_CLASS_NAME: &str = "com.zhangheng.ledger.security.LedgerKeystoreBridge";

static BRIDGE_CLASS: OnceLock<Global<JClass<'static>>> = OnceLock::new();

fn with_bridge<R>(
    f: impl FnOnce(&mut Env<'_>, &JClass<'_>, &JObject<'_>) -> jni::errors::Result<R>,
) -> Result<R> {
    let ctx = ndk_context::android_context();
    if ctx.vm().is_null() || ctx.context().is_null() {
        return Err(AppError::Io("Android 上下文未初始化".to_string()));
    }
    // SAFETY: NSH initializes ndk_context once with a process-lifetime JavaVM pointer and global Application Context reference.
    let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) };
    let result = vm.attach_current_thread(|env| -> jni::errors::Result<Result<R>> {
        // SAFETY: ndk_context holds a process-lifetime global Application Context reference; JObject in jni 0.22 has no Drop side effect.
        let app_ctx = unsafe { JObject::from_raw(env, ctx.context().cast()) };
        let jni_result = bridge_class(env, &app_ctx).and_then(|global_class| {
            let class = env.new_local_ref(global_class)?;
            f(env, &class, &app_ctx)
        });
        match jni_result {
            Ok(value) => Ok(Ok(value)),
            Err(err) => {
                if let Some(detail) = take_java_exception_message(env) {
                    Ok(Err(AppError::Io(format!(
                        "Android Keystore 调用异常：{detail}"
                    ))))
                } else {
                    Ok(Err(AppError::Io(format!(
                        "Android Keystore JNI 调用失败：{err}"
                    ))))
                }
            }
        }
    });
    match result {
        Ok(inner) => inner,
        Err(err) => Err(AppError::Io(format!(
            "Android Keystore JNI 附加线程失败：{err}"
        ))),
    }
}

fn take_java_exception_message(env: &mut Env<'_>) -> Option<String> {
    let throwable = env.exception_occurred()?;
    env.exception_clear();
    let msg = env
        .call_method(
            &throwable,
            jni_str!("toString"),
            jni_sig!("()Ljava/lang/String;"),
            &[],
        )
        .and_then(|v| v.l())
        .and_then(|obj| env.cast_local::<JString>(obj))
        .and_then(|jstr| read_jstring(env, &jstr));
    if env.exception_check() {
        env.exception_clear();
    }
    msg.ok()
        .or_else(|| Some("unknown Java exception".to_string()))
}

fn read_jstring(env: &Env<'_>, jstr: &JString<'_>) -> jni::errors::Result<String> {
    Ok(String::from(jstr.mutf8_chars(env)?))
}

fn bridge_class(
    env: &mut Env<'_>,
    app_ctx: &JObject<'_>,
) -> jni::errors::Result<&'static Global<JClass<'static>>> {
    if let Some(class) = BRIDGE_CLASS.get() {
        return Ok(class);
    }
    let loader = env
        .call_method(
            app_ctx,
            jni_str!("getClassLoader"),
            jni_sig!("()Ljava/lang/ClassLoader;"),
            &[],
        )?
        .l()?;
    let class_name = env.new_string(BRIDGE_CLASS_NAME)?;
    let loaded = env
        .call_method(
            &loader,
            jni_str!("loadClass"),
            jni_sig!("(Ljava/lang/String;)Ljava/lang/Class;"),
            &[JValue::Object(class_name.as_ref())],
        )?
        .l()?;
    let class = env.cast_local::<JClass>(loaded)?;
    let global = env.new_global_ref(class)?;
    let _ = BRIDGE_CLASS.set(global);
    BRIDGE_CLASS.get().ok_or(jni::errors::Error::NullPtr(
        "bridge class cache init failed",
    ))
}

fn read_optional_error(env: &Env<'_>, value: JObject<'_>) -> jni::errors::Result<Option<String>> {
    if value.is_null() {
        return Ok(None);
    }
    let jstr = env.cast_local::<JString>(value)?;
    Ok(Some(read_jstring(env, &jstr)?))
}

pub(crate) fn is_biometric_supported() -> bool {
    with_bridge(|env, class, app_ctx| {
        env.call_static_method(
            class,
            jni_str!("isBiometricSupported"),
            jni_sig!("(Landroid/content/Context;)Z"),
            &[JValue::Object(app_ctx)],
        )?
        .z()
    })
    .unwrap_or(false)
}

pub(crate) fn can_authenticate_biometric() -> bool {
    with_bridge(|env, class, app_ctx| {
        env.call_static_method(
            class,
            jni_str!("canAuthenticateBiometric"),
            jni_sig!("(Landroid/content/Context;)Z"),
            &[JValue::Object(app_ctx)],
        )?
        .z()
    })
    .unwrap_or(false)
}

pub(crate) fn authenticate_biometric(
    title: &str,
    subtitle: &str,
    negative_button_text: &str,
) -> Result<i32> {
    with_bridge(|env, class, app_ctx| {
        let title = env.new_string(title)?;
        let subtitle = env.new_string(subtitle)?;
        let negative = env.new_string(negative_button_text)?;
        env.call_static_method(
            class,
            jni_str!("authenticateBiometric"),
            jni_sig!(
                "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)I"
            ),
            &[
                JValue::Object(app_ctx),
                JValue::Object(title.as_ref()),
                JValue::Object(subtitle.as_ref()),
                JValue::Object(negative.as_ref()),
            ],
        )?
        .i()
    })
}

pub(crate) fn has_secret(account: &str) -> Result<bool> {
    with_bridge(|env, class, app_ctx| {
        let account = env.new_string(account)?;
        env.call_static_method(
            class,
            jni_str!("hasSecret"),
            jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Z"),
            &[JValue::Object(app_ctx), JValue::Object(account.as_ref())],
        )?
        .z()
    })
}

pub(crate) fn store_secret(account: &str, plaintext: &[u8]) -> Result<()> {
    let error = with_bridge(|env, class, app_ctx| {
        let account = env.new_string(account)?;
        let bytes = env.byte_array_from_slice(plaintext)?;
        let obj = env
            .call_static_method(
                class,
                jni_str!("storeSecret"),
                jni_sig!("(Landroid/content/Context;Ljava/lang/String;[B)Ljava/lang/String;"),
                &[
                    JValue::Object(app_ctx),
                    JValue::Object(account.as_ref()),
                    JValue::Object(bytes.as_ref()),
                ],
            )?
            .l()?;
        read_optional_error(env, obj)
    })?;
    match error {
        None => Ok(()),
        Some(message) => Err(AppError::Io(format!(
            "Android Keystore 写入失败：{message}"
        ))),
    }
}

pub(crate) fn load_secret(account: &str) -> Result<Option<Vec<u8>>> {
    with_bridge(|env, class, app_ctx| {
        let account = env.new_string(account)?;
        let obj = env
            .call_static_method(
                class,
                jni_str!("loadSecret"),
                jni_sig!("(Landroid/content/Context;Ljava/lang/String;)[B"),
                &[JValue::Object(app_ctx), JValue::Object(account.as_ref())],
            )?
            .l()?;
        if obj.is_null() {
            return Ok(None);
        }
        let array = env.cast_local::<JByteArray>(obj)?;
        Ok(Some(env.convert_byte_array(&array)?))
    })
}

pub(crate) fn delete_secret(account: &str) -> Result<()> {
    let error = with_bridge(|env, class, app_ctx| {
        let account = env.new_string(account)?;
        let obj = env
            .call_static_method(
                class,
                jni_str!("deleteSecret"),
                jni_sig!("(Landroid/content/Context;Ljava/lang/String;)Ljava/lang/String;"),
                &[JValue::Object(app_ctx), JValue::Object(account.as_ref())],
            )?
            .l()?;
        read_optional_error(env, obj)
    })?;
    match error {
        None => Ok(()),
        Some(message) => Err(AppError::Io(format!(
            "Android Keystore 删除失败：{message}"
        ))),
    }
}
