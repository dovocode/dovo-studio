cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1268"
  sha256 "965f9d46af7a34b2501b59e939a5279089969b1c5d165073aaa1793940cce662"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1268/Dovo-Studio-Nightly-0.0.9-nightly.1268-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
