cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1170"
  sha256 "f92eed4907480fd4309bf09ec0f25f567e6c196bd79cdd6d8536379cf1836bec"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1170/Dovo-Studio-Nightly-0.0.9-nightly.1170-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
