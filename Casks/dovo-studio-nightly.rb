cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1314"
  sha256 "11e54afc2822c1f8ca16260226dc9d324beb016f834511adab749b6b8e67a00b"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1314/Dovo-Studio-Nightly-0.0.9-nightly.1314-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
