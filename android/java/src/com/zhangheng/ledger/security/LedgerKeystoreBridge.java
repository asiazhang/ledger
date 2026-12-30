package com.zhangheng.ledger.security;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.hardware.fingerprint.FingerprintManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class LedgerKeystoreBridge {
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "com.zhangheng.ledger.secret_key.v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_LENGTH_BITS = 128;
    private static final int SECRET_FORMAT_VERSION = 1;
    private static final String STORE_DIR_NAME = "ledger_secrets";
    private static final long AUTH_TIMEOUT_SECONDS = 30L;

    public static final int BIOMETRY_PASSED = 0;
    public static final int BIOMETRY_CANCELLED = 1;
    public static final int BIOMETRY_UNAVAILABLE = 2;

    private static final Object INIT_LOCK = new Object();
    private static final Object STORAGE_LOCK = new Object();
    private static volatile boolean lifecycleRegistered = false;
    private static volatile WeakReference<Activity> currentActivity = new WeakReference<>(null);

    private LedgerKeystoreBridge() {}

    public static void ensureInitialized(Context context) {
        if (lifecycleRegistered || context == null) {
            return;
        }
        synchronized (INIT_LOCK) {
            if (lifecycleRegistered) {
                return;
            }
            Context appContext = context.getApplicationContext();
            if (!(appContext instanceof Application)) {
                return;
            }
            Application app = (Application) appContext;
            app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
                @Override
                public void onActivityCreated(Activity activity, Bundle savedInstanceState) {
                    currentActivity = new WeakReference<>(activity);
                }

                @Override
                public void onActivityStarted(Activity activity) {
                    currentActivity = new WeakReference<>(activity);
                }

                @Override
                public void onActivityResumed(Activity activity) {
                    currentActivity = new WeakReference<>(activity);
                }

                @Override
                public void onActivityPaused(Activity activity) {
                    if (currentActivity.get() == activity) {
                        currentActivity = new WeakReference<>(null);
                    }
                }

                @Override
                public void onActivityStopped(Activity activity) {
                    if (currentActivity.get() == activity) {
                        currentActivity = new WeakReference<>(null);
                    }
                }

                @Override
                public void onActivitySaveInstanceState(Activity activity, Bundle outState) {}

                @Override
                public void onActivityDestroyed(Activity activity) {
                    if (currentActivity.get() == activity) {
                        currentActivity = new WeakReference<>(null);
                    }
                }
            });
            lifecycleRegistered = true;
        }
    }

    public static boolean isBiometricSupported(Context context) {
        ensureInitialized(context);
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P;
    }

    public static boolean canAuthenticateBiometric(Context context) {
        ensureInitialized(context);
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            return false;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return canAuthenticateApi30(context);
        }
        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            return canAuthenticateApi29(context);
        }
        return canAuthenticateApi28(context);
    }

    private static boolean canAuthenticateApi30(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return false;
        }
        BiometricManager manager = context.getSystemService(BiometricManager.class);
        if (manager == null) {
            return false;
        }
        int authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK;
        return manager.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @SuppressWarnings("deprecation")
    private static boolean canAuthenticateApi29(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return false;
        }
        BiometricManager manager = context.getSystemService(BiometricManager.class);
        return manager != null && manager.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @SuppressWarnings("deprecation")
    private static boolean canAuthenticateApi28(Context context) {
        PackageManager pm = context.getPackageManager();
        if (pm == null || !pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)) {
            return false;
        }
        try {
            FingerprintManager manager = context.getSystemService(FingerprintManager.class);
            return manager != null && manager.isHardwareDetected() && manager.hasEnrolledFingerprints();
        } catch (SecurityException error) {
            return false;
        }
    }

    public static int authenticateBiometric(
            Context context,
            String title,
            String subtitle,
            String negativeButtonText
    ) {
        ensureInitialized(context);
        if (!canAuthenticateBiometric(context)) {
            return BIOMETRY_UNAVAILABLE;
        }
        if (title == null || title.isEmpty() || negativeButtonText == null || negativeButtonText.isEmpty()) {
            return BIOMETRY_UNAVAILABLE;
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return BIOMETRY_UNAVAILABLE;
        }
        Activity activity = currentActivity.get();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            return BIOMETRY_UNAVAILABLE;
        }

        CountDownLatch latch = new CountDownLatch(1);
        AtomicInteger outcome = new AtomicInteger(BIOMETRY_UNAVAILABLE);
        AtomicBoolean settled = new AtomicBoolean(false);
        CancellationSignal cancellationSignal = new CancellationSignal();

        Runnable finishCancel = () -> {
            if (settled.compareAndSet(false, true)) {
                outcome.set(BIOMETRY_CANCELLED);
                latch.countDown();
            }
        };

        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> {
            if (settled.get()) {
                return;
            }
            if (activity.isFinishing() || activity.isDestroyed()) {
                if (settled.compareAndSet(false, true)) {
                    outcome.set(BIOMETRY_UNAVAILABLE);
                    latch.countDown();
                }
                return;
            }
            try {
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                        .setTitle(title)
                        .setNegativeButton(
                                negativeButtonText,
                                activity.getMainExecutor(),
                                (dialog, which) -> finishCancel.run()
                        );
                if (subtitle != null && !subtitle.isEmpty()) {
                    builder.setSubtitle(subtitle);
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    int authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK;
                    builder.setAllowedAuthenticators(authenticators);
                }
                BiometricPrompt prompt = builder.build();
                prompt.authenticate(
                        cancellationSignal,
                        activity.getMainExecutor(),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                                if (settled.compareAndSet(false, true)) {
                                    outcome.set(BIOMETRY_PASSED);
                                    latch.countDown();
                                }
                            }

                            @Override
                            public void onAuthenticationError(int errorCode, CharSequence errString) {
                                if (settled.compareAndSet(false, true)) {
                                    outcome.set(mapBiometricError(errorCode));
                                    latch.countDown();
                                }
                            }

                            @Override
                            public void onAuthenticationFailed() {}
                        }
                );
            } catch (Throwable error) {
                if (settled.compareAndSet(false, true)) {
                    outcome.set(BIOMETRY_UNAVAILABLE);
                    latch.countDown();
                }
            }
        });

        try {
            boolean completed = latch.await(AUTH_TIMEOUT_SECONDS, TimeUnit.SECONDS);
            if (!completed) {
                settled.set(true);
                cancellationSignal.cancel();
                return BIOMETRY_CANCELLED;
            }
            return outcome.get();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            settled.set(true);
            cancellationSignal.cancel();
            return BIOMETRY_CANCELLED;
        }
    }

    private static int mapBiometricError(int errorCode) {
        switch (errorCode) {
            case BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS:
            case BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT:
            case BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE:
            case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT:
            case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT:
            case BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL:
            case BiometricPrompt.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
                return BIOMETRY_UNAVAILABLE;
            case BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED:
            case BiometricPrompt.BIOMETRIC_ERROR_CANCELED:
            case BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT:
            default:
                return BIOMETRY_CANCELLED;
        }
    }

    public static boolean hasSecret(Context context, String account) {
        if (context == null || account == null || account.isEmpty()) {
            return false;
        }
        synchronized (STORAGE_LOCK) {
            try {
                return secretFile(context, account).isFile();
            } catch (Exception error) {
                return false;
            }
        }
    }

    public static String storeSecret(Context context, String account, byte[] plaintext) {
        if (context == null || account == null || account.isEmpty() || plaintext == null) {
            return "invalid secret store arguments";
        }
        synchronized (STORAGE_LOCK) {
            File tmp = null;
            try {
                SecretKey key = getOrCreateSecretKey();
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, key);
                cipher.updateAAD(account.getBytes(StandardCharsets.UTF_8));
                byte[] iv = cipher.getIV();
                if (iv == null || iv.length == 0 || iv.length > 255) {
                    return "unexpected AES-GCM IV length";
                }
                byte[] ciphertext = cipher.doFinal(plaintext);

                ByteArrayOutputStream encoded = new ByteArrayOutputStream(2 + iv.length + ciphertext.length);
                encoded.write(SECRET_FORMAT_VERSION);
                encoded.write(iv.length);
                encoded.write(iv);
                encoded.write(ciphertext);

                File target = secretFile(context, account);
                File dir = target.getParentFile();
                if (dir == null || (!dir.exists() && !dir.mkdirs())) {
                    return "failed to create no-backup secret directory";
                }
                tmp = new File(dir, target.getName() + ".tmp");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(encoded.toByteArray());
                    fos.getFD().sync();
                }
                moveAtomically(tmp, target);
                tmp = null;
                return null;
            } catch (Exception error) {
                return formatError(error);
            } finally {
                if (tmp != null && tmp.exists()) {
                    tmp.delete();
                }
            }
        }
    }

    public static byte[] loadSecret(Context context, String account) throws Exception {
        if (context == null || account == null || account.isEmpty()) {
            throw new IllegalArgumentException("invalid secret load arguments");
        }
        synchronized (STORAGE_LOCK) {
            File target = secretFile(context, account);
            if (!target.isFile()) {
                return null;
            }
            byte[] encoded = readAllBytes(target);
            if (encoded.length < 3) {
                throw new IllegalStateException("corrupted secret envelope");
            }
            int version = encoded[0] & 0xFF;
            if (version != SECRET_FORMAT_VERSION) {
                throw new IllegalStateException("unsupported secret envelope version: " + version);
            }
            int ivLength = encoded[1] & 0xFF;
            if (ivLength == 0 || 2 + ivLength >= encoded.length) {
                throw new IllegalStateException("corrupted secret IV header");
            }
            byte[] iv = new byte[ivLength];
            System.arraycopy(encoded, 2, iv, 0, ivLength);
            int ciphertextLength = encoded.length - 2 - ivLength;
            byte[] ciphertext = new byte[ciphertextLength];
            System.arraycopy(encoded, 2 + ivLength, ciphertext, 0, ciphertextLength);

            SecretKey key = getExistingSecretKey();
            if (key == null) {
                throw new IllegalStateException("keystore key missing for stored secret");
            }
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv));
            cipher.updateAAD(account.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(ciphertext);
        }
    }

    public static String deleteSecret(Context context, String account) {
        if (context == null || account == null || account.isEmpty()) {
            return null;
        }
        synchronized (STORAGE_LOCK) {
            try {
                File target = secretFile(context, account);
                if (target.exists() && !target.delete()) {
                    return "failed to delete stored secret file";
                }
                return null;
            } catch (Exception error) {
                return formatError(error);
            }
        }
    }

    private static String formatError(Throwable error) {
        String message = error.getMessage();
        return message != null && !message.isEmpty()
                ? error.getClass().getSimpleName() + ": " + message
                : error.getClass().getSimpleName();
    }

    private static SecretKey getExistingSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        return null;
    }

    private static SecretKey getOrCreateSecretKey() throws Exception {
        SecretKey existing = getExistingSecretKey();
        if (existing != null) {
            return existing;
        }
        KeyGenerator generator = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES,
                KEYSTORE_PROVIDER
        );
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .setUserAuthenticationRequired(false)
                .build();
        generator.init(spec);
        return generator.generateKey();
    }

    private static File secretFile(Context context, String account) throws Exception {
        File root = new File(context.getNoBackupFilesDir(), STORE_DIR_NAME);
        return new File(root, sha256Hex(account) + ".bin");
    }

    private static String sha256Hex(String input) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
        char[] hex = new char[hash.length * 2];
        final char[] digits = "0123456789abcdef".toCharArray();
        for (int i = 0; i < hash.length; i++) {
            int v = hash[i] & 0xFF;
            hex[i * 2] = digits[v >>> 4];
            hex[i * 2 + 1] = digits[v & 0x0F];
        }
        return new String(hex);
    }

    private static byte[] readAllBytes(File file) throws IOException {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            while ((read = fis.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            return out.toByteArray();
        }
    }

    private static void moveAtomically(File source, File target) throws IOException {
        try {
            Files.move(
                    source.toPath(),
                    target.toPath(),
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING
            );
        } catch (AtomicMoveNotSupportedException ignored) {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
