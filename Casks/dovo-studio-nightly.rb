cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1183"
  sha256 "6727b7285c3576131f9243b68e59677e51c5fea507b03e9167ded88a80c62ae3"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1183/Dovo-Studio-Nightly-0.0.9-nightly.1183-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
