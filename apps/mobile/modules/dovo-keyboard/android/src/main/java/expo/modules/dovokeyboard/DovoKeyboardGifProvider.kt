package expo.modules.dovokeyboard

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Serves cached animated GIF files downloaded by Dovo Keyboard to host apps via
 * InputConnection.commitContent / ClipboardManager URI grants. Read-only and
 * strictly confined to cacheDir/dovo_keyboard_gifs.
 */
class DovoKeyboardGifProvider : ContentProvider() {
  override fun onCreate(): Boolean = true

  private fun resolveGifFile(uri: Uri): File? {
    val ctx = context ?: return null
    val segments = uri.pathSegments
    if (segments.size != 1) return null
    val name = segments[0]
    if (!SAFE_NAME.matches(name)) return null
    val dir = File(ctx.cacheDir, GIF_CACHE_DIR)
    val file = File(dir, name)
    val canonicalDir = runCatching { dir.canonicalPath }.getOrNull() ?: return null
    val canonicalFile = runCatching { file.canonicalPath }.getOrNull() ?: return null
    if (!canonicalFile.startsWith("$canonicalDir/")) return null
    return file
  }

  override fun getType(uri: Uri): String? =
    if (resolveGifFile(uri) != null) "image/gif" else null

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?,
  ): Cursor? {
    val file = resolveGifFile(uri) ?: return null
    if (!file.isFile) return null
    val cols = projection ?: arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
    val cursor = MatrixCursor(cols, 1)
    val row = Array<Any?>(cols.size) { idx ->
      when (cols[idx]) {
        OpenableColumns.DISPLAY_NAME -> file.name
        OpenableColumns.SIZE -> file.length()
        else -> null
      }
    }
    cursor.addRow(row)
    return cursor
  }

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    if (mode != "r") throw SecurityException("DovoKeyboardGifProvider is read-only")
    val file = resolveGifFile(uri) ?: throw FileNotFoundException("Invalid GIF URI")
    if (!file.isFile) throw FileNotFoundException("GIF file not found")
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
  override fun update(
    uri: Uri,
    values: ContentValues?,
    selection: String?,
    selectionArgs: Array<out String>?,
  ): Int = 0

  companion object {
    const val GIF_CACHE_DIR = "dovo_keyboard_gifs"
    private val SAFE_NAME = Regex("^[A-Za-z0-9._-]{1,120}\\.gif$")
  }
}
