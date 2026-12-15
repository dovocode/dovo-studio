class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1312"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1312/Dovo-Server-Nightly-0.0.9-nightly.1312-macos-arm64.tar.gz"
      sha256 "d1c5c88e73eed96f3ae59419336d2a5db271b476ce80b435e71667ff7f1f6e0a"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1312/Dovo-Server-Nightly-0.0.9-nightly.1312-linux-arm64.tar.gz"
      sha256 "0932528188de41e7e5bd1f76ee509088299537d7ceb5fcf2ea07138457272393"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1312/Dovo-Server-Nightly-0.0.9-nightly.1312-linux-x64.tar.gz"
      sha256 "db02e8655010957336ec9fce69b1d366e188b45882ac117ae774bcdfd28516df"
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
