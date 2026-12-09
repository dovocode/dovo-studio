cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1227"
  sha256 "c81af477ab07702eb11e313921b7300614e4b1dce1089de1ea507077ddddc7d8"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1227/Dovo-Studio-Nightly-0.0.9-nightly.1227-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
