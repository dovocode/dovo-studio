cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1237"
  sha256 "d46f1f2773e3e76be95af7e2c8019d7085e9fba1ae59f9393d49888812bf2cd7"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1237/Dovo-Studio-Nightly-0.0.9-nightly.1237-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
