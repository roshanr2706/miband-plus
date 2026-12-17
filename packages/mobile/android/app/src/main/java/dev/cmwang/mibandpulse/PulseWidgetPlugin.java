package dev.cmwang.mibandpulse;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives today's recovery, strain and sleep from the web layer after each sync, stores them
 * for the home screen widget and asks the widget to redraw. Labels arrive already translated.
 */
@CapacitorPlugin(name = "PulseWidget")
public class PulseWidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences.Editor e = ctx
            .getSharedPreferences(PulseWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
            .edit();
        putNullableInt(e, "recovery", call, "recovery");
        putNullableInt(e, "strain", call, "strain");
        putNullableInt(e, "sleep", call, "sleep");
        e.putString("zone", call.getString("zone", ""));
        e.putString("date", call.getString("date", ""));
        e.putString("labelRecovery", call.getString("labelRecovery", "Recovery"));
        e.putString("labelStrain", call.getString("labelStrain", "Strain"));
        e.putString("labelSleep", call.getString("labelSleep", "Sleep"));
        e.putString("footer", call.getString("footer", ""));
        e.apply();
        PulseWidgetProvider.refreshAll(ctx);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Context ctx = getContext();
        ctx.getSharedPreferences(PulseWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply();
        PulseWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    private static void putNullableInt(SharedPreferences.Editor e, String key, PluginCall call, String field) {
        Integer v = call.getInt(field);
        if (v == null) {
            e.remove(key);
        } else {
            e.putInt(key, v);
        }
    }
}
