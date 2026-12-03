cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1158"
  sha256 "0eb9a25b0d863948a5efb5519d3db6a3292ae06566a4e9567228e2a8b30c15fa"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1158/Dovo-Studio-Nightly-0.0.9-nightly.1158-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
