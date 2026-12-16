cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1324"
  sha256 "b7629134f078e1ff1e929d56b12a84e3c16ec874233dd0b11931bef16cbe6ed0"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1324/Dovo-Studio-Nightly-0.0.9-nightly.1324-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
