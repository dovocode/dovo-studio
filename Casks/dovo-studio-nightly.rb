cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1292"
  sha256 "b5ae0a820f00a43e64f5e756d9f3c9252ca7303341e71342d9feb74f0c840786"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1292/Dovo-Studio-Nightly-0.0.9-nightly.1292-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
