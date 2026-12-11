class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1264"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1264/Dovo-Server-Nightly-0.0.9-nightly.1264-macos-arm64.tar.gz"
      sha256 "92570a4c7b763659ce74b7b2c59e93569535b95f95b52d2f01e63d277e3cd8c4"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1264/Dovo-Server-Nightly-0.0.9-nightly.1264-linux-arm64.tar.gz"
      sha256 "bdf599ce0a914f4d4dfe317a31c37c12942c5b3b46e17cddca56dc3663a06445"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1264/Dovo-Server-Nightly-0.0.9-nightly.1264-linux-x64.tar.gz"
      sha256 "8bf2f95570040af489bebeb851e57809e7a3ca55690efc175d3d6a161b1cc720"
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
