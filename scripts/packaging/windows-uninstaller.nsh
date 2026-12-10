!include "${__FILEDIR__}/../../apps/desktop/build/browser-associations.nsh"

# electron-builder signs this file before compiling the final installer, then deletes it.
# Check the exact file that NSIS embeds, while it is still available.
!ifndef BUILD_UNINSTALLER
  !system 'node "${__FILEDIR__}/verify-windows-signature.mjs" "${UNINSTALLER_OUT_FILE}"' = 0
!endif
