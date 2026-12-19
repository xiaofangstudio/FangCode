package studio.xiaofang.fangcode;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Rational;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final String CHANNEL_ID = "fc_approval";
    private static final int NOTIFY_ID = 47001;
    private static final int REQ_NOTIFY = 9001;
    private static final String ACTION_APPROVE = "studio.xiaofang.fangcode.PIP_APPROVE";
    private static final String ACTION_REJECT = "studio.xiaofang.fangcode.PIP_REJECT";

    private boolean inPip = false;
    private boolean pipApproval = false;
    private String pipTitle = "";
    private BroadcastReceiver pipReceiver;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureChannel();
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) {
                wv.getSettings().setDomStorageEnabled(true);
                wv.getSettings().setMediaPlaybackRequiresUserGesture(false);
                wv.addJavascriptInterface(new NativeBridge(), "FangNative");
            }
        } catch (Exception ignored) { }

        pipReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent != null ? intent.getAction() : null;
                android.util.Log.i("FangPiP", "onReceive action=" + action);
                if (ACTION_APPROVE.equals(action) || ACTION_REJECT.equals(action)) {
                    dispatchPipAction(ACTION_APPROVE.equals(action) ? "approve" : "reject");
                }
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_APPROVE);
        filter.addAction(ACTION_REJECT);
        try {
            ContextCompat.registerReceiver(this, pipReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        } catch (Exception ignored) { }
    }

    private void dispatchPipAction(final String action) {
        runOnUiThread(() -> {
            try {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv != null) {
                    android.util.Log.i("FangPiP", "dispatchPipAction " + action);
                    wv.evaluateJavascript("window.__fcPiP && window.__fcPiP('" + action + "')", null);
                }
            } catch (Exception ignored) { }
        });
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        inPip = isInPictureInPictureMode;
        if (inPip) updatePipParams();
        runOnUiThread(() -> {
            try {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv != null) {
                    wv.evaluateJavascript("window.dispatchEvent(new CustomEvent('fc-pip',{detail:{inPip:" + (inPip ? "true" : "false") + "}}))", null);
                }
            } catch (Exception ignored) { }
        });
    }

    private PictureInPictureParams.Builder basePipParams() {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder();
        b.setAspectRatio(new Rational(9, 16));
        if (Build.VERSION.SDK_INT >= 31) {
            b.setSeamlessResizeEnabled(false);
        }
        return b;
    }

    private void updatePipParams() {
        if (Build.VERSION.SDK_INT < 26 || !inPip) return;
        try {
            PictureInPictureParams.Builder b = basePipParams();
            if (pipApproval) {
                Icon iconNo = Icon.createWithResource(this, R.drawable.ic_pip_reject);
                Icon iconYes = Icon.createWithResource(this, R.drawable.ic_pip_allow);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
                PendingIntent rejectPi = PendingIntent.getBroadcast(this, 2, new Intent(ACTION_REJECT).setPackage(getPackageName()), flags);
                PendingIntent approvePi = PendingIntent.getBroadcast(this, 3, new Intent(ACTION_APPROVE).setPackage(getPackageName()), flags);
                List<RemoteAction> actions = new ArrayList<>();
                actions.add(new RemoteAction(iconNo, "拒绝", pipTitle == null ? "" : pipTitle, rejectPi));
                actions.add(new RemoteAction(iconYes, "允许", pipTitle == null ? "" : pipTitle, approvePi));
                b.setActions(actions);
            }
            setPictureInPictureParams(b.build());
        } catch (Exception ignored) { }
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "审批与任务提醒", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("小方需要你审批或回答问题时提醒你");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 140, 70, 140});
            ch.enableLights(true);
            nm.createNotificationChannel(ch);
        } catch (Exception ignored) { }
    }

    private class NativeBridge {
        @JavascriptInterface
        public boolean isNative() {
            return true;
        }

        @JavascriptInterface
        public boolean enterPip() {
            if (Build.VERSION.SDK_INT < 26) return false;
            if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false;
            runOnUiThread(() -> {
                try {
                    enterPictureInPictureMode(basePipParams().build());
                } catch (Exception ignored) { }
            });
            return true;
        }

        @JavascriptInterface
        public void exitPip() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(MainActivity.this, MainActivity.class);
                    i.setFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                    startActivity(i);
                } catch (Exception ignored) { }
            });
        }

        @JavascriptInterface
        public void setPipApproval(boolean active, String title) {
            String next = title == null ? "" : title;
            if (active == pipApproval && next.equals(pipTitle)) return;
            pipApproval = active;
            pipTitle = next;
            runOnUiThread(MainActivity.this::updatePipParams);
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33) {
                if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFY));
                }
            }
        }

        @JavascriptInterface
        public boolean postNotification(String title, String body) {
            try {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
                ensureChannel();
                Intent open = new Intent(MainActivity.this, MainActivity.class);
                open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
                PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 100, open, flags);
                String t = title == null ? "FangCode" : title;
                String b = body == null ? "" : body;
                NotificationCompat.Builder nb = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_fc)
                    .setContentTitle(t)
                    .setContentText(b)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(b))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(false)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setContentIntent(pi);
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                nm.notify(NOTIFY_ID, nb.build());
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void clearNotification() {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(NOTIFY_ID);
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public void vibrate(long ms) {
            try {
                Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                long dur = Math.max(20, Math.min(800, ms));
                if (Build.VERSION.SDK_INT >= 26) {
                    v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(dur);
                }
            } catch (Exception ignored) { }
        }
    }

    @Override
    public void onDestroy() {
        try {
            if (pipReceiver != null) unregisterReceiver(pipReceiver);
        } catch (Exception ignored) { }
        super.onDestroy();
    }
}