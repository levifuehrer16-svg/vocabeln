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
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android / Samsung One UI Liquid-Glass Home-Screen Widget for Vocabeln V2.
 * Displays the featured vocabulary word, a compact daily selection list with status,
 * interactive quick-launchers (Lernen starten, Wiederholen, Podcast), and word cycling.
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

    private static final int COLOR_STATUS_DONE = Color.parseColor("#58B98D");
    private static final int COLOR_STATUS_OPEN = Color.parseColor("#9FB4CC");
    private static final int COLOR_WORD_DONE = Color.parseColor("#AEB7C4");
    private static final int COLOR_WORD_OPEN = Color.parseColor("#F7F5F0");

    private static final int[] ROW_IDS = new int[]{
            R.id.widget_list_row_1,
            R.id.widget_list_row_2,
            R.id.widget_list_row_3,
            R.id.widget_list_row_4
    };
    private static final int[] STATUS_IDS = new int[]{
            R.id.widget_list_status_1,
            R.id.widget_list_status_2,
            R.id.widget_list_status_3,
            R.id.widget_list_status_4
    };
    private static final int[] WORD_IDS = new int[]{
            R.id.widget_list_word_1,
            R.id.widget_list_word_2,
            R.id.widget_list_word_3,
            R.id.widget_list_word_4
    };
    private static final int[] TRANS_IDS = new int[]{
            R.id.widget_list_trans_1,
            R.id.widget_list_trans_2,
            R.id.widget_list_trans_3,
            R.id.widget_list_trans_4
    };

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

    private static PendingIntent createLaunchTabIntent(Context context, int requestCode, String tabName) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.putExtra(EXTRA_OPEN_TAB, tabName);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String word = prefs.getString(KEY_WORD, "Vocabeln V2");
        String translation = prefs.getString(KEY_TRANSLATION, "Tippe zum Lernen starten");
        String progress = prefs.getString(KEY_PROGRESS, "Heute 0/20 · 0T Serie");
        String wordsJson = prefs.getString(KEY_WORDS_JSON, "[]");

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_vocabeln);
        views.setTextViewText(R.id.widget_word, word);
        views.setTextViewText(R.id.widget_translation, translation);
        views.setTextViewText(R.id.widget_progress, progress);

        Bundle opts = mgr.getAppWidgetOptions(appWidgetId);
        int minHeightDp = opts != null ? opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180) : 180;
        int maxRows = minHeightDp < 165 ? 2 : ROW_IDS.length;

        JSONArray arr = null;
        try {
            arr = new JSONArray(wordsJson);
        } catch (Exception ignored) {
        }

        int itemCount = arr != null ? arr.length() : 0;
        if (itemCount > 0) {
            views.setViewVisibility(R.id.widget_daily_list_container, View.VISIBLE);
            int visibleCount = Math.min(itemCount, maxRows);
            for (int i = 0; i < ROW_IDS.length; i++) {
                if (i < visibleCount) {
                    JSONObject obj = arr.optJSONObject(i);
                    String rowWord = obj != null ? obj.optString("word", "") : "";
                    String rowTrans = obj != null ? obj.optString("translation", "") : "";
                    String rowLevel = obj != null ? obj.optString("level", "") : "";
                    boolean rowDone = obj != null && obj.optBoolean("done", false);

                    String wordDisplay = rowLevel.isEmpty() ? rowWord : (rowWord + " · " + rowLevel);
                    views.setViewVisibility(ROW_IDS[i], View.VISIBLE);
                    views.setTextViewText(STATUS_IDS[i], rowDone ? "✓" : "○");
                    views.setTextColor(STATUS_IDS[i], rowDone ? COLOR_STATUS_DONE : COLOR_STATUS_OPEN);
                    views.setTextViewText(WORD_IDS[i], wordDisplay);
                    views.setTextColor(WORD_IDS[i], rowDone ? COLOR_WORD_DONE : COLOR_WORD_OPEN);
                    views.setTextViewText(TRANS_IDS[i], rowTrans);
                } else {
                    views.setViewVisibility(ROW_IDS[i], View.GONE);
                }
            }
            int remainingMore = itemCount - visibleCount;
            if (remainingMore > 0) {
                views.setViewVisibility(R.id.widget_list_more, View.VISIBLE);
                views.setTextViewText(R.id.widget_list_more, "+" + remainingMore + " weitere im Tagespaket");
            } else {
                views.setViewVisibility(R.id.widget_list_more, View.GONE);
            }
        } else {
            views.setViewVisibility(R.id.widget_daily_list_container, View.GONE);
        }

        // Interactive Quick-Launch & Navigation PendingIntents
        PendingIntent openLoopRootPi = createLaunchTabIntent(context, 101, "loop");
        PendingIntent openPodcastPi = createLaunchTabIntent(context, 102, "podcast");
        PendingIntent openLoopBtnPi = createLaunchTabIntent(context, 104, "loop");
        PendingIntent openReviewBtnPi = createLaunchTabIntent(context, 105, "daily-review");

        views.setOnClickPendingIntent(R.id.widget_root, openLoopRootPi);
        views.setOnClickPendingIntent(R.id.widget_open_loop_btn, openLoopBtnPi);
        views.setOnClickPendingIntent(R.id.widget_open_review_btn, openReviewBtnPi);
        views.setOnClickPendingIntent(R.id.widget_daily_list_container, openReviewBtnPi);
        views.setOnClickPendingIntent(R.id.widget_open_podcast_btn, openPodcastPi);

        // Next word cycle button on Home Screen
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
