package com.vocabeln.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * Separate 1x1 Ultra-Mini Streak Widget (Quiet Scholar FOMO).
 * Keeps VocabelnWidgetProvider untouched.
 */
public class StreakWidgetProvider extends AppWidgetProvider {
    public static final String PREFS_NAME = VocabelnWidgetProvider.PREFS_NAME;
    public static final String KEY_STREAK_DAYS = "streak_days";
    public static final String KEY_COMPLETED_TODAY = "completed_today";
    public static final String KEY_REMAINING_CARDS = "remaining_cards";
    public static final String KEY_SYNC_DATE = "sync_date";

    public static final String ACTION_FOMO_TICK = "com.vocabeln.app.STREAK_FOMO_TICK";

    private static final int REQ_ALARM_1800 = 2101;
    private static final int REQ_ALARM_2130 = 2102;
    private static final int REQ_ALARM_0000 = 2103;

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        scheduleFomoAlarms(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
        scheduleFomoAlarms(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager appWidgetManager, int appWidgetId, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions);
        updateSingleWidget(context, appWidgetManager, appWidgetId);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_FOMO_TICK.equals(intent.getAction())) {
            updateAllWidgets(context);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        if (mgr == null) return;
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, StreakWidgetProvider.class));
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, mgr, id);
            }
        }
        scheduleFomoAlarms(context);
    }

    public static void scheduleFomoAlarms(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        scheduleNextTime(context, am, 18, 0, REQ_ALARM_1800);
        scheduleNextTime(context, am, 21, 30, REQ_ALARM_2130);
        scheduleNextTime(context, am, 0, 0, REQ_ALARM_0000);
    }

    private static void scheduleNextTime(Context context, AlarmManager am, int hour, int minute, int reqCode) {
        Calendar target = Calendar.getInstance();
        target.set(Calendar.HOUR_OF_DAY, hour);
        target.set(Calendar.MINUTE, minute);
        target.set(Calendar.SECOND, 5);
        target.set(Calendar.MILLISECOND, 0);
        if (target.getTimeInMillis() <= System.currentTimeMillis()) {
            target.add(Calendar.DAY_OF_YEAR, 1);
        }

        Intent intent = new Intent(context, StreakWidgetProvider.class);
        intent.setAction(ACTION_FOMO_TICK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getBroadcast(context, reqCode, intent, flags);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC, target.getTimeInMillis(), pi);
            } else {
                am.set(AlarmManager.RTC, target.getTimeInMillis(), pi);
            }
        } catch (Exception ignored) {
        }
    }

    private static String todayIso() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int streakDays = Math.max(0, prefs.getInt(KEY_STREAK_DAYS, 0));
        int remainingCards = Math.max(0, prefs.getInt(KEY_REMAINING_CARDS, 0));
        String savedDate = prefs.getString(KEY_SYNC_DATE, "");
        boolean sameDay = todayIso().equals(savedDate);
        boolean completedToday = sameDay && prefs.getBoolean(KEY_COMPLETED_TODAY, false);

        Calendar now = Calendar.getInstance();
        int minutesOfDay = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        int minsUntilMidnight = Math.max(1, 24 * 60 - minutesOfDay);
        int remHours = minsUntilMidnight / 60;
        int remMins = minsUntilMidnight % 60;
        int ceilHours = Math.max(1, (int) Math.ceil(minsUntilMidnight / 60.0));

        boolean isNightMode = (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        int normalPrimary = isNightMode ? 0xFFFFFFFF : 0xFF18181B;
        int normalMuted = isNightMode ? 0xFFD4D4DC : 0xFF52525B;
        int hairlineColor = isNightMode ? 0xFF3A3A42 : 0xFFD6D3CC;
        int greenAccent = isNightMode ? 0xFF58B98D : 0xFF2E8B57;
        int amberAccent = isNightMode ? 0xFFD9822B : 0xFF9A5B13;

        int bgRes;
        int barColor;
        int numColor = normalPrimary;
        int subColor = normalMuted;
        int expColor = normalMuted;
        String subCode;
        String expandedText;

        if (completedToday) {
            bgRes = R.drawable.streak_bg_done;
            barColor = 0xFF2E8B57;
            subCode = "✓";
            subColor = greenAccent;
            expColor = greenAccent;
            expandedText = "Tage · ✓ Gesichert";
        } else if (minutesOfDay >= 21 * 60 + 30) {
            // Spätabend-Alarm (ab 21:30)
            bgRes = R.drawable.streak_bg_crimson;
            barColor = 0x66FFFFFF;
            numColor = 0xFFFFFFFF;
            subColor = 0xFFFFFFFF;
            expColor = 0xFFFCE8E8;
            subCode = ceilHours + "h";
            expandedText = "Tage · Noch " + remHours + "h " + remMins + "m";
        } else if (minutesOfDay >= 18 * 60) {
            // Abend-FOMO (18:00 - 21:29)
            bgRes = R.drawable.streak_bg_amber;
            barColor = amberAccent;
            subColor = amberAccent;
            expColor = amberAccent;
            subCode = ceilHours + "h";
            expandedText = "Tage · Noch " + remHours + "h " + remMins + "m";
        } else {
            // Tagsüber offen (< 18:00)
            bgRes = R.drawable.streak_bg_open;
            barColor = hairlineColor;
            subCode = String.valueOf(remainingCards);
            expandedText = "Tage · Noch " + remHours + "h " + remMins + "m";
        }

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_streak);
        views.setInt(R.id.streak_widget_root, "setBackgroundResource", bgRes);
        views.setTextViewText(R.id.streak_number, String.valueOf(streakDays));
        views.setTextColor(R.id.streak_number, numColor);
        views.setTextViewText(R.id.streak_sub_code, subCode);
        views.setTextColor(R.id.streak_sub_code, subColor);
        views.setTextViewText(R.id.streak_expanded_text, expandedText);
        views.setTextColor(R.id.streak_expanded_text, expColor);
        views.setInt(R.id.streak_bottom_bar, "setColorFilter", barColor);

        Bundle opts = mgr.getAppWidgetOptions(appWidgetId);
        int minW = opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) : 0;
        boolean isWide = minW >= 110;
        views.setViewVisibility(R.id.streak_expanded_text, isWide ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.streak_sub_code, isWide ? View.GONE : View.VISIBLE);

        Intent launch = new Intent(context, MainActivity.class);
        launch.setAction("com.vocabeln.app.OPEN_TODAY");
        launch.putExtra(VocabelnWidgetProvider.EXTRA_OPEN_TAB, "today");
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent launchPi = PendingIntent.getActivity(context, 2100 + appWidgetId, launch, piFlags);
        views.setOnClickPendingIntent(R.id.streak_widget_root, launchPi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
