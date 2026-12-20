package studio.xiaofang.fangcode;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 扫码深链桥：通过 Capacitor 插件在 WebView 加载前完成注册，
 * 避免 raw addJavascriptInterface 注入过晚导致扫码打开 App 后拿不到配对链接。
 */
@CapacitorPlugin(name = "FangPair")
public class FangPairPlugin extends Plugin {
    @PluginMethod
    public void consume(PluginCall call) {
        String url = "";
        try {
            if (getActivity() instanceof MainActivity) {
                url = ((MainActivity) getActivity()).consumePairUrl();
            }
        } catch (Exception ignored) { }
        JSObject ret = new JSObject();
        ret.put("url", url == null ? "" : url);
        call.resolve(ret);
    }
}