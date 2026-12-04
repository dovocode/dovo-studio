cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1168"
  sha256 "221a696b59c9378d00cb8386fcdd74d5221e79cbc84f5048183d30f981f3217f"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1168/Dovo-Studio-Nightly-0.0.9-nightly.1168-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
