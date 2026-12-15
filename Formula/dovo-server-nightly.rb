class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1311"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1311/Dovo-Server-Nightly-0.0.9-nightly.1311-macos-arm64.tar.gz"
      sha256 "a815e8737960ec79ffacbb164ae9980ce9d0a1ce6c73a96c67c2f2eeab776558"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1311/Dovo-Server-Nightly-0.0.9-nightly.1311-linux-arm64.tar.gz"
      sha256 "36a17cb5758ddef7b87bd70473396058100fb7234b22843ed748002920954d79"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1311/Dovo-Server-Nightly-0.0.9-nightly.1311-linux-x64.tar.gz"
      sha256 "7043ec1ef87bbfbd51f8863d3423f9ece70e70548e74e0ec7e9281bb8417c27d"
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
