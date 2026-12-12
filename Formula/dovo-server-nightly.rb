class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1278"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1278/Dovo-Server-Nightly-0.0.9-nightly.1278-macos-arm64.tar.gz"
      sha256 "38772e218c02a33c8945e78fb7dfb91b5becfac744063af16be6e9fa33652561"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1278/Dovo-Server-Nightly-0.0.9-nightly.1278-linux-arm64.tar.gz"
      sha256 "381f3b6772d1b9ae3d8583322fa385646378c67db511f723ed768d59c3a0e79a"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1278/Dovo-Server-Nightly-0.0.9-nightly.1278-linux-x64.tar.gz"
      sha256 "afb4526fdb30150ef8fedf4bd793de3e0128414b191b365312f7a0d6eb48c88a"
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
