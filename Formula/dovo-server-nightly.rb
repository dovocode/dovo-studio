class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1203"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1203/Dovo-Server-Nightly-0.0.9-nightly.1203-macos-arm64.tar.gz"
      sha256 "88b2bc0db5ac077ccbc2fcf0a43fa203e524c6b46f9aa32795a426c62deb506a"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1203/Dovo-Server-Nightly-0.0.9-nightly.1203-linux-arm64.tar.gz"
      sha256 "45f6633364561378dc80f962e8fc7f1b2a1ad61f879fdc7739a2a50873c58d46"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1203/Dovo-Server-Nightly-0.0.9-nightly.1203-linux-x64.tar.gz"
      sha256 "15fc703ffdfbe90b7451419de524704d11ee7a1c0209a1479c0fc6faeedfa99a"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end
