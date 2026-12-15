cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1311"
  sha256 "c2bb030d363f8f866da3b9acd5d54f2d171985bf6782ac87cfaf3fb04b3ce04e"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1311/Dovo-Studio-Nightly-0.0.9-nightly.1311-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
