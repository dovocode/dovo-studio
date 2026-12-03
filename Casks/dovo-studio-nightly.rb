cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1153"
  sha256 "da287b988bc18f1e53e4e2bbc0463ffadd400eeec6c8cc10d98dc36bb75a5cc0"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1153/Dovo-Studio-Nightly-0.0.9-nightly.1153-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
