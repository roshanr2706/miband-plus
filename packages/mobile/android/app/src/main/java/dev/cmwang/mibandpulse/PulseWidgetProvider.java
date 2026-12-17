package dev.cmwang.mibandpulse;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/**
 * Home screen widget showing today's recovery, strain and sleep score. Values are pushed by
 * {@link PulseWidgetPlugin} after each sync; the widget never reads health data itself.
 */
public class PulseWidgetProvider extends AppWidgetProvider {

    static final String PREFS_NAME = "miband_pulse_widget_v1";
    private static final String EMPTY = "–";

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) {
            manager.updateAppWidget(id, buildViews(context));
        }
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, PulseWidgetProvider.class));
        if (ids.length == 0) return;
        RemoteViews views = buildViews(context);
        for (int id : ids) {
            manager.updateAppWidget(id, views);
        }
    }

    static RemoteViews buildViews(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_pulse);

        v.setTextViewText(R.id.widget_recovery_value, formatPct(p, "recovery"));
        v.setTextViewText(R.id.widget_strain_value, formatPct(p, "strain"));
        v.setTextViewText(R.id.widget_sleep_value, p.contains("sleep") ? String.valueOf(p.getInt("sleep", 0)) : EMPTY);
        v.setTextViewText(R.id.widget_recovery_label, p.getString("labelRecovery", context.getString(R.string.widget_label_recovery)));
        v.setTextViewText(R.id.widget_strain_label, p.getString("labelStrain", context.getString(R.string.widget_label_strain)));
        v.setTextViewText(R.id.widget_sleep_label, p.getString("labelSleep", context.getString(R.string.widget_label_sleep)));
        String footer = p.getString("footer", "");
        v.setTextViewText(R.id.widget_footer, footer.isEmpty() ? context.getString(R.string.widget_open_app) : footer);
        v.setTextColor(R.id.widget_recovery_value, context.getColor(zoneColor(p.getString("zone", ""))));

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(
            context,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        v.setOnClickPendingIntent(R.id.widget_root, pi);
        return v;
    }

    private static String formatPct(SharedPreferences p, String key) {
        return p.contains(key) ? p.getInt(key, 0) + "%" : EMPTY;
    }

    private static int zoneColor(String zone) {
        switch (zone) {
            case "green":
                return R.color.widget_zone_green;
            case "yellow":
                return R.color.widget_zone_yellow;
            case "red":
                return R.color.widget_zone_red;
            default:
                return R.color.widget_text_primary;
        }
    }
}
