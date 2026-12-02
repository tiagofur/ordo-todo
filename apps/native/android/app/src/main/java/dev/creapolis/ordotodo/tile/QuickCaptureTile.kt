package dev.creapolis.ordotodo.tile

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.TileService
import dev.creapolis.ordotodo.MainActivity

/**
 * Quick Settings tile (F4a): one tap opens capture from anywhere.
 * The shell routes the action to the capture sheet on the Hoy tab.
 */
class QuickCaptureTile : TileService() {
    override fun onClick() {
        super.onClick()
        val intent =
            packageManager.getLaunchIntentForPackage(packageName)?.apply {
                action = MainActivity.ACTION_CAPTURE
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            } ?: return
        if (Build.VERSION.SDK_INT >= 34) {
            // The Intent overload throws on API 34+ once targetSdk >= 34.
            val pending =
                PendingIntent.getActivity(
                    this,
                    0,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            startActivityAndCollapse(pending)
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }
}
