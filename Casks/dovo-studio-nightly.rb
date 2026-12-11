cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1264"
  sha256 "57a2da30d09aae8d8b9f0897f89f61abe6d80ee7d6be9cc4be9aa85b0ffdd577"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1264/Dovo-Studio-Nightly-0.0.9-nightly.1264-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
