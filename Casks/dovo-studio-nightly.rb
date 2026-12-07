cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1199"
  sha256 "d319acb41a1bd86038e41bb3a64243420240fb35c361ac1d13c30a9f69d2aab1"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1199/Dovo-Studio-Nightly-0.0.9-nightly.1199-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
