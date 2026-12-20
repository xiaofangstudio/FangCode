package studio.xiaofang.fangcode;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.BroadcastReceiver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Rational;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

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
    private String pendingPairUrl = null;

    private void capturePairIntent(Intent intent) {
        try {
            if (intent == null) return;
            String action = intent.getAction();
            Uri data = intent.getData();
            if (!Intent.ACTION_VIEW.equals(action) || data == null) return;
            String s = data.toString();
            if (s == null || !s.contains("room=") || !s.contains("token=")) return;
            if (s.startsWith("fangcode://") || s.startsWith("https://fc.fanggame.company")) {
                pendingPairUrl = s;
            }
        } catch (Exception ignored) { }
    }

    private void dispatchPairUrl(String url) {
        if (url == null) return;
        runOnUiThread(() -> {
            try {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv != null) {
                    // 先放进 inbox，React 尚未挂载时 __fcPair 还不存在也不会丢；已挂载则立即触发
                    String js = "(function(u){window.__fcPairInbox=u;try{if(window.__fcPair)window.__fcPair(u);}catch(e){}})(%s)";
                    wv.evaluateJavascript(String.format(js, JSONObject.quote(url)), null);
                }
            } catch (Exception ignored) { }
        });
    }

    /** 供 FangPair 插件与 raw JS 桥共同调用：取走暂存的配对链接（只清一次） */
    public synchronized String consumePairUrl() {
        String u = pendingPairUrl;
        pendingPairUrl = null;
        return u == null ? "" : u;
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        capturePairIntent(intent);
        // 不在这里清空：等 JS 真正消费后再清，避免 WebView 还没准备好时链接被丢掉
        if (pendingPairUrl != null) dispatchPairUrl(pendingPairUrl);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        capturePairIntent(getIntent());
        // Capacitor 插件必须在 super.onCreate 之前注册，保证 web 侧一启动就能调用
        registerPlugin(FangPairPlugin.class);
        super.onCreate(savedInstanceState);
        ensureChannel();
        try {
            WebView wv = getBridge().getWebView();
            if (wv != null) {
                wv.getSettings().setDomStorageEnabled(true);
                wv.getSettings().setMediaPlaybackRequiresUserGesture(false);
                // 关掉系统自动填充高亮和默认焦点框：部分安卓 ROM 会在聚焦输入框时画一圈粗黑框
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    wv.setImportantForAutofill(WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
                    wv.setDefaultFocusHighlightEnabled(false);
                }
                wv.setFocusableInTouchMode(true);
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
        public String consumePairUrl() {
            return MainActivity.this.consumePairUrl();
        }

        /** 配对信息落到原生 SharedPreferences：WebView 缓存被清或升级覆盖也不会丢绑定 */
        @JavascriptInterface
        public void savePair(String server, String room, String token) {
            try {
                getSharedPreferences("fc_pair", Context.MODE_PRIVATE).edit()
                    .putString("server", server == null ? "" : server)
                    .putString("room", room == null ? "" : room)
                    .putString("token", token == null ? "" : token)
                    .apply();
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String loadPair() {
            try {
                android.content.SharedPreferences sp = getSharedPreferences("fc_pair", Context.MODE_PRIVATE);
                JSONObject o = new JSONObject();
                o.put("server", sp.getString("server", ""));
                o.put("room", sp.getString("room", ""));
                o.put("token", sp.getString("token", ""));
                return o.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void clearPair() {
            try {
                getSharedPreferences("fc_pair", Context.MODE_PRIVATE).edit().clear().apply();
            } catch (Exception ignored) { }
        }

        /** 保存全屏查看器里的图片 / HTML / 文档到系统下载目录 */
        @JavascriptInterface
        public void saveFile(String base64, String mime, String name) {
            try {
                byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                String safe = (name == null || name.trim().isEmpty()) ? ("fangcode-" + System.currentTimeMillis()) : name.replaceAll("[\\\\/:*?\"<>|]+", "_");
                String m = (mime == null || mime.trim().isEmpty()) ? "application/octet-stream" : mime;
                boolean saved = false;
                String where = "下载/FangCode/" + safe;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        ContentValues cv = new ContentValues();
                        cv.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                        cv.put(MediaStore.Downloads.MIME_TYPE, m);
                        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/FangCode");
                        cv.put(MediaStore.Downloads.IS_PENDING, 1);
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                        if (uri != null) {
                            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                                if (os != null) { os.write(data); os.flush(); }
                            }
                            cv.clear();
                            cv.put(MediaStore.Downloads.IS_PENDING, 0);
                            getContentResolver().update(uri, cv, null, null);
                            saved = true;
                        }
                    } catch (Exception ignored) { }
                }
                if (!saved) {
                    File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "FangCode");
                    if (!dir.exists()) dir.mkdirs();
                    File out = new File(dir, safe);
                    try (FileOutputStream fos = new FileOutputStream(out)) { fos.write(data); fos.flush(); }
                    where = out.getAbsolutePath();
                    saved = true;
                }
                if (saved) {
                    final String msg = "已保存到 " + where;
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
                } else {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "保存失败", Toast.LENGTH_SHORT).show());
                }
            } catch (Exception e) {
                final String msg = "保存失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage());
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
            }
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

    private void exitByBack() {
        super.onBackPressed();
    }

    @Override
    public void onBackPressed() {
        WebView wv = getBridge() != null ? getBridge().getWebView() : null;
        if (wv == null) { super.onBackPressed(); return; }
        wv.evaluateJavascript("(function(){try{return window.__fcBack ? !!window.__fcBack() : false;}catch(e){return false;}})()", value -> {
            if ("true".equals(value)) return;
            runOnUiThread(this::exitByBack);
        });
    }

    @Override
    public void onDestroy() {
        try {
            if (pipReceiver != null) unregisterReceiver(pipReceiver);
        } catch (Exception ignored) { }
        super.onDestroy();
    }
}