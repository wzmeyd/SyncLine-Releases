package dev.syncline.player;

import android.content.Intent;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SyncLineAudio")
public class SyncLineAudioPlugin extends Plugin {
    private static SyncLineAudioPlugin instance;

    @Override
    public void load() {
        super.load();
        instance = this;
    }

    public static void emitMediaAction(String action) {
        if (instance != null) {
            JSObject ret = new JSObject();
            ret.put("action", action);
            instance.notifyListeners("mediaAction", ret);
        }
    }

    @PluginMethod
    public void updatePlaybackState(PluginCall call) {
        String title = call.getString("title", "SyncLine");
        String artist = call.getString("artist", "");
        boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        long position = call.getInt("position", 0);
        long duration = call.getInt("duration", 0);

        Intent intent = new Intent(getContext(), SyncLineAudioService.class);
        intent.setAction(SyncLineAudioService.ACTION_UPDATE);
        intent.putExtra("title", title);
        intent.putExtra("artist", artist);
        intent.putExtra("isPlaying", isPlaying);
        intent.putExtra("position", position);
        intent.putExtra("duration", duration);

        ContextCompat.startForegroundService(getContext(), intent);
        call.resolve();
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        Intent intent = new Intent(getContext(), SyncLineAudioService.class);
        intent.setAction(SyncLineAudioService.ACTION_STOP);
        getContext().startService(intent);
        call.resolve();
    }
}
