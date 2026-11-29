cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1132"
  sha256 "2b519a75c5f684f48ca3cbad3d98512e702a24c97cdb39c6b58cc145938e5875"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1132/Dovo-Studio-Nightly-0.0.9-nightly.1132-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
