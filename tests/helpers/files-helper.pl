# Runs the real zfsm-files.pl without Linux: only openat2 and /proc are replaced. ZFSM_READDIR_ERROR
# names a folder entry after which reading that folder fails.
use strict;
use warnings;
no warnings qw(redefine once);
use Errno ();
BEGIN {
    my %broken;
    *CORE::GLOBAL::readdir = sub(*) {
        my $handle = $_[0];
        if (delete $broken{"$handle"}) { $! = Errno::EIO(); return undef; }
        my $name = CORE::readdir($handle);
        $broken{"$handle"} = 1 if defined($name) && $name eq ($ENV{ZFSM_READDIR_ERROR} // '');
        return $name;
    };
}
use Fcntl qw(:DEFAULT);
require $ENV{ZFSM_HELPER};
my %paths;
{
    no strict 'refs';
    *{'main::platform'} = sub {};
    *{'main::anchor'} = sub { $paths{fileno($_[0])} };
    *{'main::open_beneath'} = sub {
        my ($base, $path, $flags) = @_;
        my $parent = $paths{fileno($base)} // '';
        my $full = $path eq '' ? ($parent || '/') : ($parent eq '/' ? '' : $parent) . '/' . main::utfpath($path);
        sysopen(my $handle, $full, $flags | O_NOFOLLOW) or main::file_error('Path is unavailable: ' . $path);
        $paths{fileno($handle)} = $full;
        return $handle;
    };
}
eval { main::main(); 1 } or do { my $error = $@; $error =~ s/\s+$//; print STDERR JSON::PP->new->utf8->encode({error => $error}) . "\n"; exit 1; };
