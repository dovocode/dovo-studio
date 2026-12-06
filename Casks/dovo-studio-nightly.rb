cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1184"
  sha256 "ceea3c01843031703d4a6a416d7f310c399e71347520b3cdc8a3a9f3808f018c"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1184/Dovo-Studio-Nightly-0.0.9-nightly.1184-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
