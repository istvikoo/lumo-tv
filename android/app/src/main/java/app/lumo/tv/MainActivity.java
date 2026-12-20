package app.lumo.tv;

import android.animation.ObjectAnimator;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.core.splashscreen.SplashScreen;
import androidx.core.splashscreen.SplashScreenViewProvider;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    private SplashScreenViewProvider splash;
    private ObjectAnimator pulse;
    private boolean ready;
    private final Runnable timeout = this::hideSplash;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen launch = SplashScreen.installSplashScreen(this);
        registerPlugin(LaunchPlugin.class);
        registerPlugin(ExternalPlayerPlugin.class);
        registerPlugin(StatsDevicePlugin.class);
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(LumoProxyPlugin.class);
        super.onCreate(savedInstanceState);
        launch.setOnExitAnimationListener(provider -> {
            splash = provider;
            if (ready) {
                hideSplash();
                return;
            }
            pulse = ObjectAnimator.ofFloat(provider.getIconView(), View.ALPHA, 1f, 0.72f);
            pulse.setDuration(600);
            pulse.setRepeatMode(ObjectAnimator.REVERSE);
            pulse.setRepeatCount(ObjectAnimator.INFINITE);
            pulse.start();
            // Always reveal WebView, even if the JS bundle fails to start.
            provider.getView().postDelayed(timeout, 6000);
        });
    }

    private void hideSplash() {
        ready = true;
        if (splash == null) return;
        splash.getView().removeCallbacks(timeout);
        if (pulse != null) {
            pulse.cancel();
            pulse = null;
        }
        SplashScreenViewProvider provider = splash;
        splash = null;
        provider.getView().animate().alpha(0f).setDuration(150).withEndAction(provider::remove);
    }

    @Override
    public void onDestroy() {
        if (splash != null) splash.getView().removeCallbacks(timeout);
        if (pulse != null) pulse.cancel();
        super.onDestroy();
    }

    @CapacitorPlugin(name = "Launch")
    public static class LaunchPlugin extends Plugin {
        @PluginMethod
        public void rendered(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            activity.runOnUiThread(() -> {
                WebView web = getBridge().getWebView();
                if (Build.VERSION.SDK_INT >= 23) {
                    web.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long id) { activity.hideSplash(); }
                    });
                } else {
                    web.postOnAnimation(activity::hideSplash);
                }
            });
            call.resolve();
        }
    }
}
