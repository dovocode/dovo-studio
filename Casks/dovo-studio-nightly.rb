cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1350"
  sha256 "2b7d3a683f318629fdd1069bac5381fcca4baff285fdb9b87ab1b7bc411c0aa0"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1350/Dovo-Studio-Nightly-0.0.9-nightly.1350-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
