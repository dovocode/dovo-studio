cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1137"
  sha256 "f14feb804dba7905623e3d653101e97012f4d1f44c51aa80049e340a46a840f5"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1137/Dovo-Studio-Nightly-0.0.9-nightly.1137-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
