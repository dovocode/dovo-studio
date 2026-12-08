cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1205"
  sha256 "4c59ccd6a9d47831c5c844f16bd0180c42287aca8fbb8ea10ca9e55a87c1f12f"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1205/Dovo-Studio-Nightly-0.0.9-nightly.1205-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
