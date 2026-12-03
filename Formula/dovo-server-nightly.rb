class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1153"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1153/Dovo-Server-Nightly-0.0.9-nightly.1153-macos-arm64.tar.gz"
      sha256 "793d43f2f288ef1f6f195b322003fccb16a1703e5a0abf79e0ac58a5e4da5981"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1153/Dovo-Server-Nightly-0.0.9-nightly.1153-linux-arm64.tar.gz"
      sha256 "fda716ec0c5e2324c046b1d2fd5cf666bffb7850e77a8f734d2c0fd8016153a0"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1153/Dovo-Server-Nightly-0.0.9-nightly.1153-linux-x64.tar.gz"
      sha256 "c7ac69a25e8bc0c501fef7966b3bb6eb1cbd91dea9f962a6e2b64f3274f6ac78"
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
