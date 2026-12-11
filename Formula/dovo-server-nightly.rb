class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1268"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1268/Dovo-Server-Nightly-0.0.9-nightly.1268-macos-arm64.tar.gz"
      sha256 "bd466cbedd460f27b34c28b119ee0e7b0ba9858cf8a033f3b19e9be9d0dfced5"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1268/Dovo-Server-Nightly-0.0.9-nightly.1268-linux-arm64.tar.gz"
      sha256 "6611dd0667f9c183d27528a7918e2e1200170d2f9c2b4a1214bf492357a64f76"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1268/Dovo-Server-Nightly-0.0.9-nightly.1268-linux-x64.tar.gz"
      sha256 "f546404bca2f9ef5844eb34e78dca34d8699ddd322cd10b905484a2c56d59802"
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
