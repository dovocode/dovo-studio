cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1446"
  sha256 "9ec47592c8b9ef27af107c64dcbdbb91c15b45eb1f3abfe347a10bcfc89e9b35"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1446/Dovo-Studio-Nightly-0.0.9-nightly.1446-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
