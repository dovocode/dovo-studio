cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1145"
  sha256 "ac7509af86d5fd44f606451d546d303984d07e83a0b74d863d2fae53e555117f"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1145/Dovo-Studio-Nightly-0.0.9-nightly.1145-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
