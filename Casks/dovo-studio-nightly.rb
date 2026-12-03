cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1161"
  sha256 "e366ddcea2cfef92ba6825db638ac85ff719d2bde3fe9cf2e17f21e9318eb65f"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1161/Dovo-Studio-Nightly-0.0.9-nightly.1161-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
