cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1195"
  sha256 "7ec0af6437ece2879cd637d98eaa3bb72f8f4726c1fb6f927ff4caef706ccd58"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1195/Dovo-Studio-Nightly-0.0.9-nightly.1195-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
