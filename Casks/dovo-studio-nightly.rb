cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1192"
  sha256 "d1c59494e28b05e38b2db9eb0e105c34ab9435a21dd3746a5ab6a49114ecd59e"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1192/Dovo-Studio-Nightly-0.0.9-nightly.1192-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
