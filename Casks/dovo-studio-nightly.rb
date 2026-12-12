cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1278"
  sha256 "93714b5dbfdef33f8948ff2546eb22a199f21516aadf85e60679263c4dcff0bf"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1278/Dovo-Studio-Nightly-0.0.9-nightly.1278-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
