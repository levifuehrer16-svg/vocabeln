package com.vocabeln.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

/**
 * Schlichtes Streak-Widget ohne Hintergrundbilder.
 *
 * 1. Zustand Gesichert: Liquid-Glass Obsidian, 20dp Rundung,
 *    Statuspunkt oben rechts, Serif-Zahl (#F7F5F0), "TAGE" (#C4C7CE).
 * 2. Zustand Offen / Abend-FOMO (ab 18:00 Uhr): Liquid-Glass Bernstein,
 *    20dp Rundung, Serif-Zahl (#FFF9F0), Monospace-Countdown ("Xh Ym") und
 *    schmale Fortschrittsleiste am unteren Rand.
 * 3. Auf kleinen 1x1-Flächen (40–99dp): Zahl skaliert und sauber zentriert,
 *    TAGE / Countdown bei zu wenig Platz ausgeblendet.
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

    @Override
    public void onAppWidgetOptionsChanged(
            Context context,
            AppWidgetManager appWidgetManager,
            int appWidgetId,
            Bundle newOptions
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
        updateSingleWidget(context, appWidgetManager, appWidgetId);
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

        Bundle opts = mgr.getAppWidgetOptions(appWidgetId);
        int minW = opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110) : 110;
        int minH = opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110) : 110;
        boolean isCompact1x1 = minW < 100 || minH < 100;
        boolean isUltraTiny = minW < 65 || minH < 65;

        int fallbackOpacity = prefs.getInt(VocabelnWidgetProvider.KEY_WIDGET_OPACITY, 72);
        int fallbackWhite = prefs.getInt(VocabelnWidgetProvider.KEY_WIDGET_WHITE_ALPHA, 10);
        int fallbackBlack = prefs.getInt(VocabelnWidgetProvider.KEY_WIDGET_BLACK_ALPHA, 75);

        int widgetOpacity = prefs.getInt(VocabelnWidgetProvider.KEY_SMALL_OPACITY, fallbackOpacity);
        int whiteAlpha = prefs.getInt(VocabelnWidgetProvider.KEY_SMALL_WHITE_ALPHA, fallbackWhite);
        int blackAlpha = prefs.getInt(VocabelnWidgetProvider.KEY_SMALL_BLACK_ALPHA, fallbackBlack);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_streak);
        views.setTextViewText(R.id.streak_number, String.valueOf(streak));
        float numberSizeSp = isUltraTiny ? 24f : (isCompact1x1 ? 32f : 52f);
        views.setTextViewTextSize(R.id.streak_number, TypedValue.COMPLEX_UNIT_SP, numberSizeSp);

        boolean flameSwap = prefs.getBoolean(VocabelnWidgetProvider.KEY_SMALL_FLAME_SWAP, false);
        boolean useAmber = flameSwap ? !isSecuredToday : isSecuredToday;

        views.setImageViewBitmap(
                R.id.streak_widget_bg_image,
                VocabelnWidgetProvider.buildGlassBgBitmap(
                        180, 180, 32f,
                        widgetOpacity, whiteAlpha, blackAlpha,
                        useAmber, false
                )
        );

        int flameColor = useAmber
                ? Color.parseColor("#F59E0B")
                : Color.parseColor("#111111");
        views.setViewVisibility(R.id.small_widget_flame_icon, View.VISIBLE);
        views.setInt(R.id.small_widget_flame_icon, "setColorFilter", flameColor);

        if (isEveningFomo) {
            // Zustand Offen / Abend-FOMO (ab 18:00 Uhr) — ruhige Schiefer-Bernstein-Fläche
            views.setTextColor(R.id.streak_number, COLOR_NUMBER_FOMO);

            views.setViewVisibility(R.id.streak_subtitle, View.GONE);
            if (isUltraTiny || minH < 85 || minW < 85) {
                views.setViewVisibility(R.id.streak_countdown, View.GONE);
            } else {
                int totalMinutesRemaining = Math.max(0, (24 * 60) - (hour * 60 + minute));
                int remHours = totalMinutesRemaining / 60;
                int remMins = totalMinutesRemaining % 60;
                String countdown = String.format(Locale.US, "%dh %02dm", remHours, remMins);

                views.setViewVisibility(R.id.streak_countdown, View.VISIBLE);
                views.setTextViewText(R.id.streak_countdown, countdown);
                views.setTextViewTextSize(R.id.streak_countdown, TypedValue.COMPLEX_UNIT_SP, isCompact1x1 ? 10f : 12f);
                views.setTextColor(R.id.streak_countdown, COLOR_COUNTDOWN_FOMO);
            }

            if (isUltraTiny) {
                views.setViewVisibility(R.id.streak_fomo_progress, View.GONE);
            } else {
                int elapsedEveningMinutes = Math.max(0, Math.min(360, (hour - 18) * 60 + minute));
                views.setViewVisibility(R.id.streak_fomo_progress, View.VISIBLE);
                views.setProgressBar(R.id.streak_fomo_progress, 360, elapsedEveningMinutes, false);
            }
        } else {
            // Zustand Gesichert (oder tagsüber vor 18:00 Uhr ohne Abend-FOMO) — ruhige Schiefer-Fläche
            views.setTextColor(R.id.streak_number, COLOR_NUMBER_SECURED);

            if (isCompact1x1) {
                views.setViewVisibility(R.id.streak_subtitle, View.GONE);
            } else {
                views.setViewVisibility(R.id.streak_subtitle, View.VISIBLE);
                views.setTextViewText(R.id.streak_subtitle, "TAGE");
                views.setTextColor(R.id.streak_subtitle, COLOR_SUBTITLE_SECURED);
            }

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
