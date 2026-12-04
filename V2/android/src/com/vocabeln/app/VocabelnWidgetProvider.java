package com.vocabeln.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android / Samsung One UI Home-Screen Widget for Vocabeln V2.
 * Displays the current Daily Loop word, progress/streak, and 1-tap launchers for
 * Daily Loop, TTS Podcast, and Next Word cycling directly on the home screen.
 */
public class VocabelnWidgetProvider extends AppWidgetProvider {
    public static final String PREFS_NAME = "vocabeln_widget_prefs";
    public static final String KEY_WORD = "word";
    public static final String KEY_TRANSLATION = "translation";
    public static final String KEY_PROGRESS = "progress";
    public static final String KEY_WORDS_JSON = "words_json";
    public static final String KEY_WORD_INDEX = "word_index";

    public static final String ACTION_NEXT_WORD = "com.vocabeln.app.WIDGET_NEXT_WORD";
    public static final String EXTRA_OPEN_TAB = "extra_open_tab";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_NEXT_WORD.equals(intent.getAction())) {
            cycleNextWord(context);
            updateAllWidgets(context);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        ComponentName cn = new ComponentName(context, VocabelnWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids != null && ids.length > 0) {
            for (int id : ids) {
                updateSingleWidget(context, mgr, id);
            }
        }
    }

    private static void cycleNextWord(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String json = prefs.getString(KEY_WORDS_JSON, "[]");
        try {
            JSONArray arr = new JSONArray(json);
            if (arr.length() > 0) {
                int nextIdx = (prefs.getInt(KEY_WORD_INDEX, 0) + 1) % arr.length();
                JSONObject item = arr.getJSONObject(nextIdx);
                prefs.edit()
                        .putInt(KEY_WORD_INDEX, nextIdx)
                        .putString(KEY_WORD, item.optString("word", "Vocabeln V2"))
                        .putString(KEY_TRANSLATION, item.optString("translation", ""))
                        .apply();
            }
        } catch (Exception ignored) {
        }
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String word = prefs.getString(KEY_WORD, "Vocabeln V2");
        String translation = prefs.getString(KEY_TRANSLATION, "Tippe auf Daily Loop zum Starten");
        String progress = prefs.getString(KEY_PROGRESS, "Daily Loop · Samsung Widget");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_vocabeln);
        views.setTextViewText(R.id.widget_word, word);
        views.setTextViewText(R.id.widget_translation, translation);
        views.setTextViewText(R.id.widget_progress, progress);

        // 1. Tap Loop button or card -> opens Daily Closed-Loop directly
        Intent loopIntent = new Intent(context, MainActivity.class);
        loopIntent.putExtra(EXTRA_OPEN_TAB, "loop");
        loopIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent loopPi = PendingIntent.getActivity(
                context,
                101,
                loopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_open_loop_btn, loopPi);
        views.setOnClickPendingIntent(R.id.widget_root, loopPi);

        // 2. Tap Podcast button -> opens TTS Podcast Studio directly
        Intent podIntent = new Intent(context, MainActivity.class);
        podIntent.putExtra(EXTRA_OPEN_TAB, "podcast");
        podIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent podPi = PendingIntent.getActivity(
                context,
                102,
                podIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_open_podcast_btn, podPi);

        // 3. Tap Next button -> cycles to next vocabulary word right on the Samsung Home Screen
        Intent nextIntent = new Intent(context, VocabelnWidgetProvider.class);
        nextIntent.setAction(ACTION_NEXT_WORD);
        PendingIntent nextPi = PendingIntent.getBroadcast(
                context,
                103,
                nextIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_next_btn, nextPi);

        mgr.updateAppWidget(appWidgetId, views);
    }
}
