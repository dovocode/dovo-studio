class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1137"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1137/Dovo-Server-Nightly-0.0.9-nightly.1137-macos-arm64.tar.gz"
      sha256 "13a1bb9d7f66799777f06c672587cec65f003e9a277301f01bc0c69064afcb48"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1137/Dovo-Server-Nightly-0.0.9-nightly.1137-linux-arm64.tar.gz"
      sha256 "c2e3d56234658935c547019548adc6c064c97133f88363a6dba3bcf36147b718"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1137/Dovo-Server-Nightly-0.0.9-nightly.1137-linux-x64.tar.gz"
      sha256 "6c2e171eb6899b4c71976b7adc467164dc64e62494cc5a92130cb0d2867b5743"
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
