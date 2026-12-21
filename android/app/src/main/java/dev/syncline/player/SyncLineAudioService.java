package dev.syncline.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.media.app.NotificationCompat.MediaStyle;

public class SyncLineAudioService extends Service {
    public static final String CHANNEL_ID = "syncline_playback_channel";
    public static final int NOTIFICATION_ID = 43801;

    public static final String ACTION_UPDATE = "dev.syncline.player.ACTION_UPDATE";
    public static final String ACTION_PLAY_PAUSE = "dev.syncline.player.ACTION_PLAY_PAUSE";
    public static final String ACTION_NEXT = "dev.syncline.player.ACTION_NEXT";
    public static final String ACTION_PREV = "dev.syncline.player.ACTION_PREV";
    public static final String ACTION_STOP = "dev.syncline.player.ACTION_STOP";

    private static volatile boolean activePlaying = false;

    private MediaSessionCompat mediaSession;
    private PowerManager.WakeLock wakeLock;

    private String currentTitle = "SyncLine";
    private String currentArtist = "";
    private boolean currentPlaying = false;
    private long currentPosition = 0L;
    private long currentDuration = 0L;

    public static boolean isActivePlaying() {
        return activePlaying;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();

        mediaSession = new MediaSessionCompat(this, "SyncLineMediaSession");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                SyncLineAudioPlugin.emitMediaAction("playpause");
            }

            @Override
            public void onPause() {
                SyncLineAudioPlugin.emitMediaAction("playpause");
            }

            @Override
            public void onSkipToNext() {
                SyncLineAudioPlugin.emitMediaAction("next");
            }

            @Override
            public void onSkipToPrevious() {
                SyncLineAudioPlugin.emitMediaAction("prev");
            }
        });
        mediaSession.setActive(true);

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SyncLine::PlaybackWakeLock");
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_STICKY;
        String action = intent.getAction();

        if (ACTION_STOP.equals(action)) {
            activePlaying = false;
            releaseWakeLock();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_PLAY_PAUSE.equals(action)) {
            SyncLineAudioPlugin.emitMediaAction("playpause");
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(action)) {
            SyncLineAudioPlugin.emitMediaAction("next");
            return START_STICKY;
        }
        if (ACTION_PREV.equals(action)) {
            SyncLineAudioPlugin.emitMediaAction("prev");
            return START_STICKY;
        }

        if (ACTION_UPDATE.equals(action)) {
            currentTitle = intent.getStringExtra("title");
            if (currentTitle == null || currentTitle.isEmpty()) currentTitle = "SyncLine";
            currentArtist = intent.getStringExtra("artist");
            if (currentArtist == null) currentArtist = "";
            currentPlaying = intent.getBooleanExtra("isPlaying", false);
            currentPosition = intent.getLongExtra("position", 0L);
            currentDuration = intent.getLongExtra("duration", 0L);

            activePlaying = currentPlaying;
            if (currentPlaying) acquireWakeLock();
            else releaseWakeLock();

            updateMediaSession();
            Notification notification = buildNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        }
        return START_STICKY;
    }

    private void updateMediaSession() {
        MediaMetadataCompat metadata = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDuration)
            .build();
        mediaSession.setMetadata(metadata);

        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS;

        PlaybackStateCompat state = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(
                currentPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                currentPosition,
                currentPlaying ? 1.0f : 0.0f
            )
            .build();
        mediaSession.setPlaybackState(state);
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent prevIntent = serviceActionIntent(ACTION_PREV, 1);
        PendingIntent playPauseIntent = serviceActionIntent(ACTION_PLAY_PAUSE, 2);
        PendingIntent nextIntent = serviceActionIntent(ACTION_NEXT, 3);

        int playPauseIcon = currentPlaying
            ? android.R.drawable.ic_media_pause
            : android.R.drawable.ic_media_play;
        String playPauseLabel = currentPlaying ? "Pause" : "Play";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setContentIntent(contentPending)
            .setOngoing(currentPlaying)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "Previous", prevIntent)
            .addAction(playPauseIcon, playPauseLabel, playPauseIntent)
            .addAction(android.R.drawable.ic_media_next, "Next", nextIntent)
            .setStyle(new MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2))
            .build();
    }

    private PendingIntent serviceActionIntent(String action, int reqCode) {
        Intent i = new Intent(this, SyncLineAudioService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this,
            reqCode,
            i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "SyncLine Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("SyncLine background music playback controls");
            channel.setShowBadge(false);
            NotificationManager mgr = getSystemService(NotificationManager.class);
            if (mgr != null) mgr.createNotificationChannel(channel);
        }
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(4 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        activePlaying = false;
        releaseWakeLock();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
