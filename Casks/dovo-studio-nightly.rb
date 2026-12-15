cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1306"
  sha256 "76e3f3ebf53650a291d88b92fa5e42350caa8451dfebe41b2ba694f82e7b042c"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1306/Dovo-Studio-Nightly-0.0.9-nightly.1306-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
