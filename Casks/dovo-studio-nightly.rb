cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1164"
  sha256 "f1ce7ccbd37b9081bea2c34372c3407104960e76cd7b53957d703b2cf68782f2"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1164/Dovo-Studio-Nightly-0.0.9-nightly.1164-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
