cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1214"
  sha256 "5ac7c17279a4fbe99a6335f2eee89fb95c99a858d6783e41339a0e620f7b76e9"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1214/Dovo-Studio-Nightly-0.0.9-nightly.1214-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
