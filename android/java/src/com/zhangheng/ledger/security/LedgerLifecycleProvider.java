package com.zhangheng.ledger.security;

import android.app.Activity;
import android.app.Application;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;

public final class LedgerLifecycleProvider extends ContentProvider {
    private static final int TABLET_MIN_SMALLEST_WIDTH_DP = 600;
    private static volatile boolean orientationCallbackRegistered = false;

    @Override
    public boolean onCreate() {
        Context context = getContext();
        LedgerKeystoreBridge.ensureInitialized(context);
        registerPhoneOrientationLock(context);
        return true;
    }

    private static void registerPhoneOrientationLock(Context context) {
        if (orientationCallbackRegistered || context == null) {
            return;
        }
        Context appContext = context.getApplicationContext();
        if (!(appContext instanceof Application)) {
            return;
        }
        synchronized (LedgerLifecycleProvider.class) {
            if (orientationCallbackRegistered) {
                return;
            }
            ((Application) appContext).registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
                @Override
                public void onActivityCreated(Activity activity, Bundle savedInstanceState) {
                    applyOrientationPolicy(activity);
                }

                @Override
                public void onActivityStarted(Activity activity) {}

                @Override
                public void onActivityResumed(Activity activity) {
                    applyOrientationPolicy(activity);
                }

                @Override
                public void onActivityPaused(Activity activity) {}

                @Override
                public void onActivityStopped(Activity activity) {}

                @Override
                public void onActivitySaveInstanceState(Activity activity, Bundle outState) {}

                @Override
                public void onActivityDestroyed(Activity activity) {}
            });
            orientationCallbackRegistered = true;
        }
    }

    private static void applyOrientationPolicy(Activity activity) {
        int smallestWidthDp = activity.getResources().getConfiguration().smallestScreenWidthDp;
        if (smallestWidthDp == Configuration.SMALLEST_SCREEN_WIDTH_DP_UNDEFINED) {
            return;
        }
        int current = activity.getRequestedOrientation();
        if (smallestWidthDp < TABLET_MIN_SMALLEST_WIDTH_DP) {
            if (current != ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) {
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            }
        } else if (current == ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) {
            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        return null;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
