package com.vocabeln.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

/**
 * Schlichtes Streak-Widget ohne Hintergrundbilder.
 *
 * 1. Zustand Gesichert: Mattes Obsidian-Dunkel (#141518), 20dp Rundung,
 *    Statuspunkt (#B8B9A8) oben rechts, Serif-Zahl (#F2EFE9), "TAGE" (#8A8B8E).
 * 2. Zustand Offen / Abend-FOMO (ab 18:00 Uhr): Warmes Bernstein-Terrakotta (#B56527),
 *    20dp Rundung, Serif-Zahl (#2A170A), Monospace-Countdown ("Xh Ym") und
 *    schmale Fortschrittsleiste mit hellem Bernstein-Indikator am unteren Rand.
 */
public class StreakWidgetProvider extends AppWidgetProvider {
    public static final String KEY_STREAK_COUNT = "streak_count";
    public static final String KEY_STREAK_SECURED = "streak_secured";
    public static final String KEY_STREAK_SECURED_DATE = "streak_secured_date";

    private static final int COLOR_NUMBER_SECURED = Color.parseColor("#F7F5F0");
    private static final int COLOR_NUMBER_FOMO = Color.parseColor("#FFF9F0");
    private static final int COLOR_SUBTITLE_SECURED = Color.parseColor("#C4C7CE");
    private static final int COLOR_COUNTDOWN_FOMO = Color.parseColor("#FFE6C4");

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, StreakWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, mgr, id);
            }
        }
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(
                VocabelnWidgetProvider.PREFS_NAME,
                Context.MODE_PRIVATE
        );

        int streak = Math.max(0, prefs.getInt(KEY_STREAK_COUNT, 0));
        Calendar now = Calendar.getInstance();
        String todayKey = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(now.getTime());
        String securedDate = prefs.getString(KEY_STREAK_SECURED_DATE, "");
        boolean isSecuredToday = todayKey.equals(securedDate)
                || (securedDate.isEmpty() && prefs.getBoolean(KEY_STREAK_SECURED, false));

        int hour = now.get(Calendar.HOUR_OF_DAY);
        int minute = now.get(Calendar.MINUTE);
        boolean isEveningFomo = !isSecuredToday && hour >= 18;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_streak);
        views.setTextViewText(R.id.streak_number, String.valueOf(streak));

        if (isEveningFomo) {
            // Zustand Offen / Abend-FOMO (ab 18:00 Uhr) — Liquid-Glass Bernstein
            views.setInt(R.id.streak_widget_root, "setBackgroundResource", R.drawable.widget_streak_bg_fomo);
            views.setViewVisibility(R.id.streak_status_dot, View.GONE);
            views.setTextColor(R.id.streak_number, COLOR_NUMBER_FOMO);

            int totalMinutesRemaining = Math.max(0, (24 * 60) - (hour * 60 + minute));
            int remHours = totalMinutesRemaining / 60;
            int remMins = totalMinutesRemaining % 60;
            String countdown = String.format(Locale.US, "%dh %02dm", remHours, remMins);

            views.setViewVisibility(R.id.streak_subtitle, View.GONE);
            views.setViewVisibility(R.id.streak_countdown, View.VISIBLE);
            views.setTextViewText(R.id.streak_countdown, countdown);
            views.setTextColor(R.id.streak_countdown, COLOR_COUNTDOWN_FOMO);

            int elapsedEveningMinutes = Math.max(0, Math.min(360, (hour - 18) * 60 + minute));
            views.setViewVisibility(R.id.streak_fomo_progress, View.VISIBLE);
            views.setProgressBar(R.id.streak_fomo_progress, 360, elapsedEveningMinutes, false);
        } else {
            // Zustand Gesichert (oder tagsüber vor 18:00 Uhr ohne Abend-FOMO) — Liquid-Glass Obsidian
            views.setInt(R.id.streak_widget_root, "setBackgroundResource", R.drawable.widget_streak_bg_secured);
            views.setViewVisibility(R.id.streak_status_dot, isSecuredToday ? View.VISIBLE : View.GONE);
            views.setTextColor(R.id.streak_number, COLOR_NUMBER_SECURED);

            views.setViewVisibility(R.id.streak_subtitle, View.VISIBLE);
            views.setTextViewText(R.id.streak_subtitle, "TAGE");
            views.setTextColor(R.id.streak_subtitle, COLOR_SUBTITLE_SECURED);

            views.setViewVisibility(R.id.streak_countdown, View.GONE);
            views.setViewVisibility(R.id.streak_fomo_progress, View.GONE);
        }

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.putExtra(VocabelnWidgetProvider.EXTRA_OPEN_TAB, "loop");
        launchIntent.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        PendingIntent pi = PendingIntent.getActivity(
                context,
                201,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.streak_widget_root, pi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
