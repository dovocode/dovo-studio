cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1280"
  sha256 "ca6277a77934b33b66b4057b5689cc7ede4e99d8dc3a8d0a0eaf8d19d26ab50e"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1280/Dovo-Studio-Nightly-0.0.9-nightly.1280-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
