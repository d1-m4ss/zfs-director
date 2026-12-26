#!/usr/bin/perl
# Filesystem boundary for Snapshot Explorer. No shell commands, no symlink
# traversal. Linux openat2 pins paths beneath validated ZFS roots.
use strict;
use warnings;
use utf8;
use JSON::PP;
use Encode qw(encode decode FB_CROAK LEAVE_SRC);
use Fcntl qw(:DEFAULT :mode);
use POSIX qw(uname);
use Digest::SHA qw(sha256_hex);
use IO::Handle;

my $json=JSON::PP->new->utf8->canonical;
sub file_error { die $_[0]."\n" }
sub safe_path {
    my ($p)=@_;
    file_error('Invalid relative path') if !defined($p) || ref($p) || length($p)>4096 || $p=~/\0/ || $p=~m{^/};
    return '' if $p eq '';
    my @parts=split m{/},$p,-1;
    file_error('Invalid relative path') if @parts>128 || grep { $_ eq '' || $_ eq '.' || $_ eq '..' || $_ eq '.zfs' || /^\.zfsm-(restore|archive)-/ } @parts;
    return $p;
}
sub safe_component_name {
    my ($part,$path,$context)=@_;
    file_error($context.' contains control characters: '.$path) if $part=~/[\x00-\x1F\x7F]/;
    file_error($context.' contains Windows-unsafe characters: '.$path) if $part=~m{[<>:"|?*]};
    file_error($context.' ends with a dot or space: '.$path) if $part=~/[ .]$/;
    file_error($context.' uses a reserved Windows device name: '.$path) if $part=~/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
}
sub safe_zip_path {
    my ($p)=@_;
    safe_path($p);
    file_error('Archive path is empty') if $p eq '';
    file_error('Archive path uses an unsafe backslash: '.$p) if index($p,'\\')>=0;
    my @parts=split m{/},$p,-1;
    file_error('Archive path uses an unsafe drive prefix: '.$p) if @parts && $parts[0]=~/^[A-Za-z]:/;
    for my $part (@parts) { safe_component_name($part,$p,'Archive path'); }
    return $p;
}
sub normalize_selection {
    my ($input)=@_;
    file_error('Select at least one file or folder (up to 1000 selections)') unless ref($input) eq 'ARRAY' && @$input && @$input<=1000;
    my (%seen,@out);
    for my $p (sort map { safe_path($_) } @$input) {
        file_error('Select files or folders, not the entire snapshot root') if $p eq '';
        next if $seen{$p}++ || grep { index($p,$_.'/')==0 } @out;
        push @out,$p;
    }
    return \@out;
}
sub filter_page {
    my ($entries,$filter,$sort,$direction,$offset,$hidden,$kind)=@_; $kind//='all';
    file_error('Invalid file type filter') unless $kind=~/^(all|file|directory)$/;
    $filter='' unless defined($filter); file_error('Filter is too long') if length($filter)>255;
    file_error('Invalid sort') unless $sort=~/^(name|size|mtime)$/;
    file_error('Invalid sort direction') unless $direction=~/^(asc|desc)$/;
    file_error('Invalid page') unless defined($offset) && $offset=~/^\d+$/ && $offset<=100000;
    my @rows=grep { ($kind eq 'all'||$_->{type} eq $kind) && ($hidden || substr($_->{name},0,1) ne '.') && index(lc($_->{name}),lc($filter))>=0 } @$entries;
    @rows=sort {
        (($b->{type} eq 'directory') <=> ($a->{type} eq 'directory')) ||
        (($sort eq 'name' ? lc($a->{name}) cmp lc($b->{name}) : $a->{$sort}<=>$b->{$sort}) * ($direction eq 'desc' ? -1 : 1)) || ($a->{name} cmp $b->{name})
    } @rows;
    my $total=@rows; my @page=$offset<$total ? @rows[$offset..($offset+199<$total?$offset+199:$total-1)] : ();
    return {entries=>\@page,total=>$total,offset=>0+$offset,limit=>200};
}
sub utfpath { return encode('UTF-8',$_[0],FB_CROAK|LEAVE_SRC) }
my %syscalls;
sub platform {
    my @u=uname();
    # Linux UAPI numbers differ for directory mutations. Unknown ABIs fail closed.
    my %abi=(x86_64=>[437,258,316,263],aarch64=>[437,34,276,35]);
    file_error('Snapshot Explorer requires Linux x86_64 or aarch64 with openat2 support') unless $^O eq 'linux' && exists($abi{$u[4]});
    @syscalls{qw(openat2 mkdirat renameat2 unlinkat)}=@{$abi{$u[4]}};
}
sub open_beneath {
    my ($base,$path,$flags,$root)=@_;
    # Linux openat2: NO_XDEV=1, NO_SYMLINKS=4, BENEATH=8.
    my $how=pack('Q<Q<Q<',$flags,0,4|8|($root?0:1));
    my $name=utfpath($path eq ''?'.':$path);
    my $fd=syscall($syscalls{openat2},fileno($base),$name,$how,length($how));
    file_error('Path is unavailable, crosses a mount, or contains a symbolic link: '.$path) if $fd<0;
    open(my $handle,'<&=',$fd) or file_error('Unable to pin file');
    return $handle;
}
sub root_handle {
    my ($path,$expected)=@_;
    file_error('Invalid filesystem root') unless defined($path) && $path=~m{^/} && $path!~/\0/;
    sysopen(my $slash,'/',O_RDONLY|O_DIRECTORY) or file_error('Unable to open filesystem root');
    my $handle=open_beneath($slash,substr($path,1),O_RDONLY|O_DIRECTORY,1);
    my @s=stat($handle);
    file_error('Filesystem identity changed; reopen the snapshot') unless ref($expected) eq 'HASH' && "$s[0]" eq "$expected->{dev}" && "$s[1]" eq "$expected->{ino}";
    return $handle;
}
sub anchor { return '/proc/'.($$).'/fd/'.fileno($_[0]) }
sub signature {
    my (@s)=@_; return undef unless @s;
    my $type=S_ISDIR($s[2])?'directory':S_ISREG($s[2])?'file':S_ISLNK($s[2])?'symlink':'special';
    return {dev=>"$s[0]",ino=>"$s[1]",mode=>0+$s[2],uid=>0+$s[4],gid=>0+$s[5],type=>$type,size=>($type eq 'directory'?0:0+$s[7]),mtime=>($type eq 'directory'?0:0+$s[9]),ctime=>($type eq 'directory'?0:0+$s[10])};
}
sub child_stat {
    my ($dir,$name)=@_; my @s=lstat(anchor($dir).'/'.utfpath($name)); return signature(@s);
}
sub content_identity {
    my ($root,$path,$stat)=@_;return $stat unless $stat;
    if ($stat->{type} eq 'symlink') {
        my $target=link_target_at($root,$path,$stat);
        my $fresh=path_stat($root,$path);
        file_error('Destination changed while checking conflicts') unless $fresh && $json->encode($fresh) eq $json->encode($stat);
        return {%$stat,link_target=>$target};
    }
    return $stat unless $stat->{type} eq 'file';
    my $fh=open_beneath($root,$path,O_RDONLY|O_NONBLOCK,0);my $before=signature(stat($fh));
    file_error('Destination changed while checking conflicts') unless $json->encode($before) eq $json->encode($stat);
    my $sha=Digest::SHA->new(256);$sha->addfile($fh);
    file_error('Destination changed while checking conflicts') unless $json->encode(signature(stat($fh))) eq $json->encode($before);
    return {%$stat,sha256=>$sha->hexdigest};
}
sub path_stat {
    my ($root,$p)=@_;
    return signature(stat($root)) if $p eq '';
    my @parts=split m{/},$p; my $name=pop @parts; my $parent=$root;
    for my $part (@parts) {
        my $s=child_stat($parent,$part); return undef unless $s;
        file_error('Destination contains a link or non-folder: '.$p) unless $s->{type} eq 'directory';
        $parent=open_beneath($parent,$part,O_RDONLY|O_DIRECTORY,0);
    }
    my $s=child_stat($parent,$name);
    # Even empty bind mounts must be rejected, including same-device mounts.
    open_beneath($parent,$name,O_RDONLY|O_DIRECTORY,0) if $s && $s->{type} eq 'directory';
    return $s;
}
sub read_link_child {
    my ($parent,$name,$expected)=@_;
    my $before=child_stat($parent,$name);
    file_error('Snapshot entry is unavailable: '.$name) unless $before;
    file_error('Snapshot entry changed') if $expected && $json->encode($before) ne $json->encode($expected);
    file_error('Snapshot entry is not a symbolic link: '.$name) unless $before->{type} eq 'symlink';
    my $raw=readlink(anchor($parent).'/'.utfpath($name));
    file_error('Unable to read symbolic link: '.$name) unless defined $raw;
    file_error('Symbolic link target is empty or too long: '.$name) if length($raw)==0 || length($raw)>4096;
    my $target=eval { decode('UTF-8',$raw,FB_CROAK) };
    file_error('Symbolic link target is not valid UTF-8: '.$name) if $@;
    my $after=child_stat($parent,$name);
    file_error('Snapshot entry changed') unless $after && $json->encode($after) eq $json->encode($before);
    return ($before,$target);
}
sub link_target_at {
    my ($root,$path,$expected)=@_;
    my @parts=split m{/},$path; my $name=pop @parts; my $parent=$root;
    for my $part (@parts) { $parent=open_beneath($parent,$part,O_RDONLY|O_DIRECTORY,0); }
    my (undef,$target)=read_link_child($parent,$name,$expected);
    return $target;
}
sub link_target_syntax {
    my ($path,$target)=@_;
    file_error('Invalid symbolic link target: '.$path) unless defined $target && length($target)>0 && length($target)<=4096;
    file_error('Symbolic link target is absolute: '.$path) if substr($target,0,1) eq '/';
    return $target;
}
sub safe_link_target {
    my ($root,$path,$target)=@_;
    link_target_syntax($path,$target);
    my @stack; my @dirparts=split m{/},$path; pop @dirparts;
    for my $part (@dirparts) {
        if ($part eq '..') { file_error('Invalid symbolic link path: '.$path) unless @stack; pop @stack; }
        elsif ($part ne '' && $part ne '.') { push @stack,$part; }
    }
    # Resolve the recorded target without following it at the OS level. Any
    # absolute target, root escape, reserved component or escaping link chain
    # is refused; unresolved tails (including paths beneath a regular file or
    # missing component) are still checked lexically without calling path_stat
    # beneath a non-directory.
    my @queue=split m{/},$target,-1; my $hops=1; my $non_dir_depth;
    while (@queue) {
        my $part=shift @queue;
        next if $part eq '' || $part eq '.';
        if ($part eq '..') {
            file_error('Symbolic link target escapes the snapshot root: '.$path) unless @stack;
            pop @stack;
            $non_dir_depth=undef if defined($non_dir_depth) && scalar(@stack)<$non_dir_depth;
            next;
        }
        file_error('Symbolic link target uses a reserved path: '.$path) if $part eq '.zfs' || $part=~/^\.zfsm-(restore|archive)-/;
        push @stack,$part;
        next if defined($non_dir_depth);
        my $sig=path_stat($root,join('/',@stack));
        if (!$sig || $sig->{type} eq 'file') {
            $non_dir_depth=scalar(@stack);
            next;
        }
        file_error('Symbolic link target is a special file: '.$path) if $sig->{type} eq 'special';
        if ($sig->{type} eq 'symlink') {
            file_error('Symbolic link chain is too deep: '.$path) if ++$hops>40;
            my $next=link_target_syntax($path,link_target_at($root,join('/',@stack),$sig));
            pop @stack;
            unshift @queue,split m{/},$next,-1;
        }
    }
    return $target;
}
sub safe_zip_link_target {
    my ($root,$path,$target)=@_;
    safe_link_target($root,$path,$target);
    file_error('Archive symbolic link target contains a backslash: '.$path) if index($target,'\\')>=0;
    file_error('Archive symbolic link target uses a drive prefix: '.$path) if $target=~/^[A-Za-z]:/;
    for my $part (split m{/},$target,-1) {
        next if $part eq '' || $part eq '.' || $part eq '..';
        safe_component_name($part,$path,'Archive symbolic link target');
    }
    return $target;
}
# $complete: the caller copies the whole folder, so an entry that cannot be read refuses it. A listing
# shows such an entry as unavailable instead.
sub directory_entries {
    my ($root,$path,$complete)=@_; my $dir=open_beneath($root,$path,O_RDONLY|O_DIRECTORY,0);
    opendir(my $dh,anchor($dir)) or file_error('Unable to read directory'); my @rows;
    my $raw;
    while($!=0, defined($raw=readdir($dh))) {
        next if $raw eq '.' || $raw eq '..' || $raw eq '.zfs' || $raw=~/^\.zfsm-(restore|archive)-/;
        file_error('Directory exceeds 100000 entries; select a smaller folder') if @rows>=100000;
        my $name=eval { decode('UTF-8',$raw,FB_CROAK) }; file_error('Directory contains a filename that is not valid UTF-8') if $@;
        my $s=child_stat($dir,$name);
        if (!$s) {
            next if $!{ENOENT};
            file_error('Unable to read '.join_path($path,$name).': '.$!) if $complete;
            push @rows,{name=>$name,path=>join_path($path,$name),type=>'special',size=>0,mtime=>0,available=>JSON::PP::false}; next;
        }
        my $type=$s->{type}; my $available=($type eq 'directory'||$type eq 'file')?1:0;
        if ($available) { eval { my $h=open_beneath($dir,$name,O_RDONLY|($type eq 'directory'?O_DIRECTORY:O_NONBLOCK),0); }; $available=0 if $@; }
        elsif ($type eq 'symlink') {
            eval { my $link=join_path($path,$name); my $target=link_target_at($root,$link,$s); safe_link_target($root,$link,$target); $available=1; };
            $available=0 if $@;
        }
        push @rows,{name=>$name,path=>($path eq ''?$name:$path.'/'.$name),type=>$type,size=>$s->{size},mtime=>(lstat(anchor($dir).'/'.utfpath($name)))[9]+0,available=>$available?JSON::PP::true:JSON::PP::false};
    }
    file_error('Unable to read '.($path eq ''?'the snapshot root':$path).': '.$!) if $!;
    closedir($dh); return \@rows;
}
sub make_plan {
    my ($source,$dest,$args)=@_; my $selection=normalize_selection($args->{selection});
    my $target=safe_path($args->{target}); my $mode=$args->{mode}//'new';
    file_error('Invalid restore mode') unless $mode eq 'new' || $mode eq 'overwrite';
    file_error('Use a new folder name directly inside this dataset') if $mode eq 'new' && ($target eq '' || $target=~m{/});
    my $target_stat=path_stat($dest,$target);
    file_error('Destination already exists; choose a different new folder') if $mode eq 'new' && $target_stat;
    file_error('Overwrite destination must be an existing folder in this dataset') if $mode eq 'overwrite' && (!$target_stat || $target_stat->{type} ne 'directory');
    my (@entries,%included); my $bytes=0; my @conflicts;
    my $add;
    $add=sub {
        my ($path,$recurse)=@_; return if $included{$path}++;
        file_error('Selection exceeds 100000 entries; restore smaller batches') if @entries>=100000;
        my $src=path_stat($source,$path); file_error('Snapshot entry is unavailable: '.$path) unless $src;
        my $link_target;
        if ($src->{type} eq 'symlink') {
            $link_target=link_target_at($source,$path,$src);
            safe_link_target($source,$path,$link_target);
        } elsif ($src->{type} ne 'file' && $src->{type} ne 'directory') {
            file_error('Special files cannot be restored: '.$path);
        }
        my $to=($target eq ''?'':$target.'/').$path; my $current=content_identity($dest,$to,path_stat($dest,$to));
        file_error('Destination has a different type: '.$to) if $current && $current->{type} ne $src->{type};
        my $row={path=>$path,type=>$src->{type},size=>$src->{size},source=>$src,destination=>$current}; $row->{link_target}=$link_target if $src->{type} eq 'symlink'; push @entries,$row;
        if ($src->{type} eq 'file') { $bytes+=$src->{size}; push @conflicts,$to if $current; }
        if ($src->{type} eq 'symlink' && $current) { push @conflicts,$to; }
        if ($src->{type} eq 'directory' && $recurse) { for my $e (@{directory_entries($source,$path,1)}) { $add->($e->{path},1); } }
    };
    for my $path (@$selection) {
        my @parts=split m{/},$path; pop @parts; my $parent='';
        for my $part (@parts) { $parent.=($parent eq ''?'':'/').$part; $add->($parent,0); }
        $add->($path,1);
    }
    @entries=sort { $a->{path} cmp $b->{path} } @entries;
    my @links=map { {path=>$_->{path},target=>$_->{link_target}} } grep { $_->{type} eq 'symlink' } @entries;
    return {selection=>$selection,target=>$target,mode=>$mode,entries=>\@entries,bytes=>$bytes,files=>0+grep($_->{type} eq 'file',@entries),links=>\@links,conflicts=>\@conflicts,target_identity=>$target_stat};
}
sub join_path { return $_[0] eq ''?$_[1]:$_[0].'/'.$_[1] }
sub mkdir_child {
    my ($dir,$name,$mode)=@_; my $raw=utfpath($name);
    file_error('Unable to create destination folder: '.$name) if syscall($syscalls{mkdirat},fileno($dir),$raw,$mode)!=0;
    $dir->sync or file_error('Unable to flush destination folder');
    return open_beneath($dir,$name,O_RDONLY|O_DIRECTORY,0);
}
sub ensure_parent {
    my ($root,$path)=@_; my @parts=split m{/},$path; my $name=pop @parts; my $dir=$root;
    for my $part (@parts) {
        my $s=child_stat($dir,$part);
        if ($s) { file_error('Destination folder changed') unless $s->{type} eq 'directory'; $dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,0); }
        else { $dir=mkdir_child($dir,$part,0700); }
    }
    return ($dir,$name);
}
sub move_noreplace {
    my ($from,$old,$to,$new)=@_; my $a=utfpath($old); my $b=utfpath($new);
    # Linux renameat2, RENAME_NOREPLACE=1. Never overwrite an unreviewed file.
    file_error('Destination changed while publishing; copied and original files are retained') if syscall($syscalls{renameat2},fileno($from),$a,fileno($to),$b,1)!=0;
    $from->sync && $to->sync or file_error('Unable to flush published files; inspect retained job');
}
sub reviewed_parent {
    my ($root,$path,$directories)=@_;my @parts=split m{/},$path;my $name=pop @parts;my $dir=$root;my $relative='';
    for my $part (@parts) {
        $relative=join_path($relative,$part);$dir=open_beneath($dir,$part,O_RDONLY|O_DIRECTORY,0);
        file_error('A destination folder was replaced during publication: '.$relative) unless exists($directories->{$relative}) && $json->encode(signature(stat($dir))) eq $json->encode($directories->{$relative});
    }
    return ($dir,$name);
}
sub remove_owned_empty {
    my ($parent,$name,$directory)=@_;my $raw=utfpath($name);
    file_error('Restoration finished, but temporary metadata cleanup failed') if syscall($syscalls{unlinkat},fileno($parent),$raw,$directory?512:0)!=0;
    $parent->sync or file_error('Unable to flush temporary metadata cleanup');
}
sub emit { print $json->encode($_[0])."\n" or file_error('Progress channel closed'); STDOUT->flush; }
sub rsync_run {
    my ($verify,@cmd)=@_;
    open(my $pipe,'-|',@cmd) or file_error('Unable to start file copy'); my $buffer=''; my $changed=0;
    while (read($pipe,my $chunk,8192)) {
        $buffer.=$chunk;
        while($buffer=~s/^(.*?)[\r\n]//s) {
            my $line=$1; $changed=1 if $verify && $line=~/^[<>ch\.][fdLDS]/;
            if (!$verify && $line=~/^\s*([\d,]+)\s+(\d+)%/) { my $bytes=$1; $bytes=~s/,//g; emit({phase=>'copying',bytes=>0+$bytes,percent=>int($2*.85)}); }
        }
        file_error('Unexpected copy output') if length($buffer)>65536;
    }
    close($pipe) or file_error($verify?'Copied files could not be verified':'Copy failed; current files were not replaced');
    return $changed;
}
sub rsync_copy {
    my ($source,$data,$container,$plan,$verify)=@_;
    my $list=anchor($container).'/selection.list';
    if (!$verify) {
        sysopen(my $fh,$list,O_WRONLY|O_CREAT|O_EXCL,0600) or file_error('Unable to create copy manifest'); binmode($fh);
        for my $row (@{$plan->{entries}}) { print $fh utfpath($row->{path})."\0" or file_error('Unable to write copy manifest'); }
        $fh->flush && $fh->sync or file_error('Unable to flush copy manifest; current files were not replaced');
        close($fh) or file_error('Unable to close copy manifest; current files were not replaced');
    }
    my @check=$verify?('--dry-run','--checksum'):();
    my $changed=rsync_run($verify,'/usr/bin/rsync','-aHAXS','--numeric-ids','--no-recursive','--dirs','--relative','--no-implied-dirs','--one-file-system','--from0','--files-from='.$list,'--info=progress2','--out-format=%i',@check,'--',anchor($source).'/',anchor($data).'/');
    # rsync --dirs copies everything directly inside "." once it is listed, so the
    # root metadata gets a call of its own that excludes every entry.
    $changed=rsync_run($verify,'/usr/bin/rsync','-aAX','--numeric-ids','--no-recursive','--dirs','--one-file-system','--exclude=*','--out-format=%i',@check,'--',anchor($source).'/',anchor($data).'/') || $changed;
    # One filesystem flush replaces an fsync per copied file (rsync --fsync).
    if (!$verify) { system('/bin/sync','-f',anchor($data))==0 or system('/bin/sync')==0 or file_error('Unable to flush copied files; current files were not replaced'); }
    file_error('Copied files differ from the snapshot; current files were not replaced') if $changed;
    if ($verify) {
        for my $row (@{$plan->{entries}}) {
            next unless $row->{type} eq 'symlink';
            my $src=path_stat($source,$row->{path});
            file_error('Snapshot symbolic link changed during copy') unless $src && $src->{type} eq 'symlink';
            file_error('Snapshot symbolic link changed during copy') unless link_target_at($source,$row->{path},$src) eq ($row->{link_target}//'');
            my $staged=path_stat($data,$row->{path});
            file_error('Copied symbolic link is missing or has a different type') unless $staged && $staged->{type} eq 'symlink';
            file_error('Copied symbolic link target differs from the snapshot') unless link_target_at($data,$row->{path},$staged) eq ($row->{link_target}//'');
        }
    }
}
sub restore {
    my ($source,$dest,$args)=@_; my $plan=$args->{plan};
    file_error('Invalid restore manifest') unless ref($plan) eq 'HASH' && ref($plan->{entries}) eq 'ARRAY';
    $plan->{links}=[] unless exists $plan->{links};
    file_error('Invalid restore manifest') unless ref($plan->{links}) eq 'ARRAY';
    my $fresh=make_plan($source,$dest,$plan);
    file_error('Files or destination changed since confirmation; review again') unless $json->encode($fresh) eq $json->encode($plan);
    my $id=$args->{id}; file_error('Invalid restore job') unless $id=~/^\d{8}-\d{6}-[a-f0-9]{12}$/;
    my $name='.zfsm-restore-'.$id;
    file_error('Restore staging already exists; inspect the retained job before retrying') if child_stat($dest,$name);
    my $container=mkdir_child($dest,$name,0700); my $data=mkdir_child($container,'data',0700); my $backup=mkdir_child($container,'replaced',0700);
    # JOBS-007: the folder of replaced files outlives its job record, so it says what it is.
    if ($plan->{mode} eq 'overwrite' && @{$plan->{conflicts}}) {
        my $info=anchor($container).'/restore-info.json';
        sysopen(my $fh,$info,O_WRONLY|O_CREAT|O_EXCL,0600) or file_error('Unable to describe the retained files'); binmode($fh);
        print $fh $json->encode({version=>1,restored_at=>time(),snapshot=>(defined($args->{snapshot})&&!ref($args->{snapshot})?$args->{snapshot}:''),destination=>(defined($plan->{target})&&!ref($plan->{target})?$plan->{target}:''),job=>$id})."\n" or file_error('Unable to describe the retained files');
        $fh->flush && $fh->sync or file_error('Unable to flush the retained files description'); close($fh) or file_error('Unable to close the retained files description');
    }
    emit({phase=>'copying',bytes=>0,percent=>0,staging=>$name});
    rsync_copy($source,$data,$container,$plan,0); emit({phase=>'verifying',bytes=>$plan->{bytes},percent=>86}); rsync_copy($source,$data,$container,$plan,1);
    # Complete recheck after copying, before the first live-file replacement.
    $fresh=make_plan($source,$dest,$plan);
    file_error('Destination changed during copying; current files were not replaced') unless $json->encode($fresh) eq $json->encode($plan);
    emit({phase=>'publishing',bytes=>$plan->{bytes},percent=>90});
    if ($plan->{mode} eq 'new') {
        move_noreplace($container,'data',$dest,$plan->{target});
        remove_owned_empty($container,'selection.list',0);
        remove_owned_empty($container,'replaced',1);
        remove_owned_empty($dest,$name,1);
    } else {
        my $destination=open_beneath($dest,$plan->{target},O_RDONLY|O_DIRECTORY,0); my $done=0; my @published;
        file_error('Restore destination was replaced during publication') unless $json->encode(signature(stat($destination))) eq $json->encode($plan->{target_identity});
        my %directories=map { $_->{type} eq 'directory' ? ($_->{path}=>$_->{destination}) : () } @{$plan->{entries}};
        my $publish_total=$plan->{files}+scalar(@{$plan->{links}});
        for my $row (@{$plan->{entries}}) {
            my $path=$row->{path};next if grep { index($path,$_.'/')==0 } @published;
            my ($parent,$base)=reviewed_parent($destination,$path,\%directories);
            my $current=content_identity($parent,$base,child_stat($parent,$base));
            file_error('Destination changed during publication: '.$path) unless $json->encode($current) eq $json->encode($row->{destination});
            if ($row->{type} eq 'directory') {
                if (!$current) { my ($sp,$sn)=ensure_parent($data,$path);move_noreplace($sp,$sn,$parent,$base);push @published,$path; }
                next;
            }
            if ($current) {
                my ($bp,$bn)=ensure_parent($backup,$path); move_noreplace($parent,$base,$bp,$bn);
                # rename changes ctime; every other identity/content field must
                # still match the reviewed conflict before publishing our copy.
                my $moved=content_identity($bp,$bn,child_stat($bp,$bn));my %expected=%$current;
                delete $expected{ctime};delete $moved->{ctime};
                if($json->encode($moved) ne $json->encode(\%expected)) {
                    eval { move_noreplace($bp,$bn,$parent,$base); };
                    file_error('A current file changed during replacement. The copied and current versions are retained; inspect this job before retrying');
                }
            }
            my ($sp,$sn)=ensure_parent($data,$path);
            if ($row->{type} eq 'symlink') {
                my $staged=content_identity($sp,$sn,child_stat($sp,$sn));
                file_error('Copied symbolic link changed during publication: '.$path) unless $staged && $staged->{type} eq 'symlink' && ($staged->{link_target}//'') eq ($row->{link_target}//'');
            }
            move_noreplace($sp,$sn,$parent,$base);
            $done++; emit({phase=>'publishing',files=>$done,bytes=>$plan->{bytes},percent=>90+int(9*$done/($publish_total||1)),current=>$path});
        }
    }
    emit({phase=>'completed',percent=>100,bytes=>$plan->{bytes},files=>$plan->{files},symlinks=>scalar(@{$plan->{links}}),recovery=>($plan->{mode} eq 'overwrite' && @{$plan->{conflicts}} ? $name.'/replaced' : ''),staging=>$name});
}
sub archive_name {
    my ($args)=@_;file_error('Invalid archive job') unless ($args->{id}//'')=~/^\d{8}-\d{6}-[a-f0-9]{12}$/;
    return '.zfsm-archive-'.$args->{id};
}
sub archive_entries {
    my ($source,$selection)=@_;my (%seen,@rows);my $walk;
    $walk=sub {
        my($path,$recursive)=@_;return if $seen{$path}++;safe_zip_path($path);
        file_error('Selection exceeds 100000 entries; download smaller batches') if @rows>=100000;
        my $sig=path_stat($source,$path);
        file_error('Snapshot entry is unavailable: '.$path) unless $sig;
        if ($sig->{type} eq 'symlink') {
            my $before=$sig; my $target=link_target_at($source,$path,$before);
            safe_zip_link_target($source,$path,$target);
            $sig=path_stat($source,$path);
            file_error('Snapshot entry changed') unless $sig && $json->encode($sig) eq $json->encode($before);
            push @rows,{path=>$path,stat=>$sig,mtime=>$sig->{mtime},link_target=>$target};
            return;
        }
        if ($sig->{type} eq 'directory'||$sig->{type} eq 'file') {
            my $fh=open_beneath($source,$path,O_RDONLY|O_NONBLOCK,0);my @s=stat($fh);
            file_error('Snapshot entry changed') unless $json->encode($sig) eq $json->encode(signature(@s));
            push @rows,{path=>$path,stat=>$sig,mtime=>$s[9]};
            if($recursive&&$sig->{type} eq 'directory'){for my $row (@{directory_entries($source,$path,1)}){$walk->($row->{path},1);}}
            return;
        }
        file_error('Special files cannot be archived: '.$path);
    };
    for my $path (@{normalize_selection($selection)}){my @parts=split m{/},$path;pop @parts;my $p='';for(@parts){$p=join_path($p,$_);$walk->($p,0);}$walk->($path,1);}
    return [sort {$a->{path} cmp $b->{path}} @rows];
}
# Both ZIP writers reopen each entry beneath the pinned root and compare it with the walk.
sub archive_content {
    my ($source,$row)=@_;
    if ($row->{stat}{type} eq 'symlink') {
        my $fresh=path_stat($source,$row->{path});
        file_error('Snapshot symbolic link changed') unless $fresh && $json->encode($fresh) eq $json->encode($row->{stat});
        file_error('Snapshot symbolic link changed') unless link_target_at($source,$row->{path},$fresh) eq ($row->{link_target}//'');
        safe_zip_link_target($source,$row->{path},$row->{link_target});
        my $bytes=utfpath($row->{link_target});
        file_error('Snapshot symbolic link target is invalid') unless length($bytes)==$row->{stat}{size};
        return (undef,$bytes);
    }
    my $fh=open_beneath($source,$row->{path},O_RDONLY|O_NONBLOCK,0);
    file_error('Snapshot file identity changed') unless $json->encode(signature(stat($fh))) eq $json->encode($row->{stat});
    return ($fh,undef);
}
sub archive_estimate {
    my ($rows)=@_; my %count=(file=>0,directory=>0,symlink=>0); my $bytes=0;
    for my $row (@$rows) { $count{$row->{stat}{type}}++; $bytes+=$row->{stat}{size}; }
    return {bytes=>$bytes,files=>$count{file},directories=>$count{directory},symlinks=>$count{symlink},entries=>scalar(@$rows)};
}
# Streamed ZIP. Non-empty files are raw "stored" Deflate blocks with a data descriptor, so
# streaming readers accept them and the exact length is still known before the first byte.
# Everything else is Store with a complete header. ZIP64 only where a value does not fit.
use constant ZIP_MAX=>0xFFFFFFFF;
sub zip_entry {
    my ($row)=@_; my $type=$row->{stat}{type}; my $isdir=$type eq 'directory';
    my $size=$isdir?0:$row->{stat}{size}; my $deferred=$type eq 'file' && $size>0;
    my $csize=$deferred?$size+5*int(($size+65534)/65535):$size;
    my @t=localtime($row->{mtime});
    # DOS dates cover 1980..2107. The UT field holds signed 32-bit seconds and is left out beyond them.
    my $mtime=$row->{mtime}; my $year=$t[5]//($mtime<0?0:208);
    my $dos=$year<80?33<<16:$year>207?(127<<25)|(12<<21)|(31<<16)|(23<<11)|(59<<5)|29:(($year-80)<<25)|(($t[4]+1)<<21)|($t[3]<<16)|($t[2]<<11)|($t[1]<<5)|($t[0]>>1);
    return {row=>$row,name=>utfpath($row->{path}.($isdir?'/':'')),size=>$size,csize=>$csize,deferred=>$deferred,big=>$csize>=ZIP_MAX,
        flags=>0x800|($deferred?8:0),method=>$deferred?8:0,dos=>$dos,time=>($mtime>=-2147483648&&$mtime<=2147483647?pack('vvCl<',0x5455,5,1,$mtime):''),
        external=>(($row->{stat}{mode}&0xFFFF)<<16)|($isdir?16:0)};
}
sub zip_local {
    my ($e,$crc)=@_; my $known=$e->{deferred}?0:$e->{size};
    my $extra=($e->{big}?pack('vvQ<Q<',1,16,$known,$known):'').$e->{time};
    my $size=$e->{big}?ZIP_MAX:$known;
    return pack('VvvvVVVVvv',0x04034b50,$e->{big}?45:20,$e->{flags},$e->{method},$e->{dos},$e->{deferred}?0:$crc,$size,$size,length($e->{name}),length($extra)).$e->{name}.$extra;
}
sub zip_descriptor { my ($e,$crc)=@_; return pack($e->{big}?'VVQ<Q<':'VVVV',0x08074b50,$crc,$e->{csize},$e->{size}) }
sub zip_central {
    my ($e,$crc,$offset)=@_; my $far=$offset>=ZIP_MAX;
    my $wide=($e->{big}?pack('Q<Q<',$e->{size},$e->{csize}):'').($far?pack('Q<',$offset):'');
    my $extra=($wide ne ''?pack('vv',1,length($wide)).$wide:'').$e->{time};
    return pack('VvvvvVVVVvvvvvVV',0x02014b50,(3<<8)|45,($e->{big}||$far)?45:20,$e->{flags},$e->{method},$e->{dos},$crc,
        $e->{big}?ZIP_MAX:$e->{csize},$e->{big}?ZIP_MAX:$e->{size},length($e->{name}),length($extra),0,0,0,$e->{external},$far?ZIP_MAX:$offset).$e->{name}.$extra;
}
sub zip_trailer {
    my ($count,$length,$offset)=@_; my $end='';
    if ($count>=0xFFFF || $length>=ZIP_MAX || $offset>=ZIP_MAX) {
        $end=pack('VQ<vvVVQ<Q<Q<Q<',0x06064b50,44,(3<<8)|45,45,0,0,$count,$count,$length,$offset).pack('VVQ<V',0x07064b50,0,$offset+$length,1);
    }
    return $end.pack('VvvvvVVv',0x06054b50,0,0,$count>=0xFFFF?0xFFFF:$count,$count>=0xFFFF?0xFFFF:$count,$length>=ZIP_MAX?ZIP_MAX:$length,$offset>=ZIP_MAX?ZIP_MAX:$offset,0);
}
# A reader that went away is not an error worth reporting.
sub zip_flush {
    my ($buffer)=@_; my $at=0;
    while ($at<length($$buffer)) {
        my $n=syswrite(STDOUT,$$buffer,length($$buffer)-$at,$at);
        if (!defined $n) { next if $!{EINTR}; exit 1; }
        $at+=$n;
    }
    $$buffer='';
}
sub stream_archive {
    my ($source,$args)=@_;
    require Compress::Raw::Zlib;
    my @entries=map { zip_entry($_) } @{archive_entries($source,$args->{selection})};
    # Snapshot sizes are immutable, so the headers alone give the exact length.
    my ($offset,$length)=(0,0);
    for my $e (@entries) {
        $length+=length(zip_central($e,0,$offset));
        $offset+=length(zip_local($e,0))+$e->{csize}+($e->{deferred}?length(zip_descriptor($e,0)):0);
    }
    my $total=$offset+$length+length(zip_trailer(scalar(@entries),$length,$offset));
    local $SIG{PIPE}='DEFAULT';
    emit({ready=>JSON::PP::true,size=>0+$total});
    my ($buffer,$written,@central)=('',0); my $flushed=time();
    # At least once a second while entries go by: PHP treats a silent helper as stuck.
    my $out=sub { $buffer.=$_[0]; $written+=length($_[0]); if (length($buffer)>=1048576 || time()!=$flushed) { zip_flush(\$buffer); $flushed=time(); } };
    for my $e (@entries) {
        my ($fh,$link)=archive_content($source,$e->{row});
        my $start=$written; my $crc=defined($link)?Compress::Raw::Zlib::crc32($link):0;
        $out->(zip_local($e,$crc));
        $out->($link) if defined $link;
        my $left=$e->{deferred}?$e->{size}:0;
        while ($left) {
            my $want=$left<65535?$left:65535; my $block='';
            while (length($block)<$want) {
                my $n=sysread($fh,$block,$want-length($block),length($block));
                file_error('Unable to read snapshot file') unless defined($n);
                file_error('Snapshot file is shorter than recorded') unless $n;
            }
            $left-=$want; $crc=Compress::Raw::Zlib::crc32($block,$crc);
            $out->(pack('Cvv',$left?0:1,$want,0xFFFF^$want)); $out->($block);
        }
        if ($e->{row}{stat}{type} eq 'file') {
            my $n=sysread($fh,my $rest,1);
            file_error('Snapshot file is longer than recorded') unless defined($n) && !$n;
        }
        $out->(zip_descriptor($e,$crc)) if $e->{deferred};
        push @central,zip_central($e,$crc,$start);
    }
    my $directory=$written; $out->($_) for @central;
    $out->(zip_trailer(scalar(@central),$written-$directory,$directory));
    file_error('ZIP length differs from the announced length') unless $written==$total;
    zip_flush(\$buffer);
}
sub create_archive {
    my ($source,$dest,$args)=@_;
    require IO::Compress::Zip;
    my $rows=archive_entries($source,$args->{selection});my $total=0;$total+=$_->{stat}{size} for @$rows;
    # Checked before anything is created on the dataset. Manifests of older versions have no limit.
    if (defined($args->{limit})) {
        file_error('Invalid archive size limit') unless $args->{limit}=~/^\d+$/;
        file_error('This selection is larger than '.($args->{limit}/1048576).' MiB; download it directly instead') if $total>$args->{limit};
    }
    my $container=mkdir_child($dest,archive_name($args),0700);
    sysopen(my $out,anchor($container).'/archive.part',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600) or file_error('Unable to create ZIP; check free space');binmode($out);
    file_error('Archive ownership token is unavailable') unless ($args->{archive_token}//'')=~/^[a-f0-9]{64}$/;
    sysopen(my $owner,anchor($container).'/.owner',O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600) or file_error('Unable to create archive ownership record');
    print $owner $json->encode({token=>$args->{archive_token},container_ino=>''.((stat($container))[1]),file_ino=>''.((stat($out))[1])}) or file_error('Unable to write archive ownership record');
    $owner->flush && $owner->sync && $container->sync or file_error('Unable to flush archive ownership record');close($owner);
    emit({phase=>'compressing',percent=>0,bytes=>0,total=>$total});
    my ($zip,$done,$last)=(undef,0,0);
    for my $row (@$rows){
        safe_zip_path($row->{path});
        my $isdir=$row->{stat}{type} eq 'directory';
        my $islink=$row->{stat}{type} eq 'symlink';
        my ($fh,$link_bytes)=archive_content($source,$row);
        my @options=(Name=>utfpath($row->{path}.($isdir?'/':'')),Efs=>1,Time=>$row->{mtime},ExtAttr=>($row->{stat}{mode}<<16)|($isdir?16:0),Level=>9,Zip64=>1);
        if(!$zip){$zip=IO::Compress::Zip->new($out,@options,AutoClose=>0) or file_error('ZIP compression could not start');}
        else{$zip->newStream(@options) or file_error('Unable to append ZIP entry; check free space');}
        if ($islink) {
            $zip->print($link_bytes) or file_error('ZIP write failed; check free space'); $done+=length($link_bytes);
            if(time()!= $last){emit({phase=>'compressing',percent=>int(98*$done/($total||1)),bytes=>$done,total=>$total,current=>$row->{path}});$last=time();}
        } elsif(!$isdir){while(1){my $n=sysread($fh,my $chunk,1048576);file_error('Unable to read snapshot file') unless defined($n);last unless $n;
            $zip->print($chunk) or file_error('ZIP write failed; check free space');$done+=$n;
            if(time()!= $last){emit({phase=>'compressing',percent=>int(98*$done/($total||1)),bytes=>$done,total=>$total,current=>$row->{path}});$last=time();}
        }}
    }
    $zip->close or file_error('Unable to finish ZIP; check free space');$out->flush && $out->sync or file_error('Unable to flush ZIP');close($out);
    move_noreplace($container,'archive.part',$container,'archive.zip');
    my $stat=child_stat($container,'archive.zip');
    emit({phase=>'completed',percent=>100,bytes=>$done,total=>$total,archive_size=>$stat->{size},archive_identity=>$stat});
}
sub archive_access {
    my ($dest,$args)=@_;my $name=archive_name($args);my $stat=child_stat($dest,$name);
    if(!$stat && $args->{op} eq 'archive-cleanup'){emit({removed=>JSON::PP::true});return;}
    my $container=open_beneath($dest,$name,O_RDONLY|O_DIRECTORY,0);my @s=stat($container);
    file_error('Archive cache ownership changed') unless $s[4]==0 && ($s[2]&0777)==0700;
    if($args->{op} eq 'archive-cleanup'){
        my $owner=open_beneath($container,'.owner',O_RDONLY|O_NONBLOCK,0);my @o=stat($owner);
        file_error('Archive ownership record is invalid') unless S_ISREG($o[2])&&$o[4]==0&&($o[2]&0777)==0600&&$o[7]<1024;
        local $/;my $proof=$json->decode(<$owner>);
        file_error('Archive directory was replaced; cleanup refused') unless ($proof->{token}//'') eq ($args->{archive_token}//'invalid') && ($proof->{container_ino}//'') eq "$s[1]";
        for my $file ('archive.part','archive.zip'){
            my $s=child_stat($container,$file);next unless $s;
            file_error('Archive cache contains an unexpected object') unless $s->{type} eq 'file' && $s->{uid}==0 && ($s->{mode}&0777)==0600 && $s->{ino} eq ($proof->{file_ino}//'');
            remove_owned_empty($container,$file,0);
        }
        remove_owned_empty($container,'.owner',0);remove_owned_empty($dest,$name,1);emit({removed=>JSON::PP::true});return;
    }
    my $fh=open_beneath($container,'archive.zip',O_RDONLY|O_NONBLOCK,0);my $s=signature(stat($fh));
    file_error('Archive identity changed; prepare a new ZIP') unless $s->{type} eq 'file' && $json->encode($s) eq $json->encode($args->{archive_identity});
    emit({ready=>JSON::PP::true,size=>$s->{size}});
    while(1){my $n=sysread($fh,my $bytes,1048576);file_error('Unable to read ZIP') unless defined($n);last unless $n;print STDOUT $bytes or last;}
}
sub main {
    platform(); binmode(STDIN); binmode(STDOUT); $|=1; umask(0077);
    my $input=\*STDIN;
    if (@ARGV) {
        file_error('Invalid file helper arguments') unless @ARGV==2 && $ARGV[0] eq '--request-file';
        sysopen(my $fh,$ARGV[1],O_RDONLY|O_NOFOLLOW) or file_error('Restore manifest is unavailable');
        my @s=stat($fh);file_error('Invalid restore manifest ownership') unless S_ISREG($s[2]) && $s[4]==0 && ($s[2]&0077)==0;
        $input=$fh;
    }
    my $raw=''; while(read($input,my $chunk,65536)) { $raw.=$chunk; file_error('Request is too large') if length($raw)>64*1024*1024; }
    my $args=$json->decode($raw); file_error('Invalid request') unless ref($args) eq 'HASH';
    my $op=$args->{op}//'';
    if($op eq 'archive-download'||$op eq 'archive-cleanup'){archive_access(root_handle($args->{destination},$args->{destination_identity}),$args);return;}
    my $source=root_handle($args->{source},$args->{source_identity});
    if ($op eq 'archive-estimate') { emit(archive_estimate(archive_entries($source,$args->{selection}))); }
    elsif ($op eq 'archive-stream') { stream_archive($source,$args); }
    elsif ($op eq 'list') { my $path=safe_path($args->{path}//''); emit(filter_page(directory_entries($source,$path),$args->{filter}//'',$args->{sort}//'name',$args->{direction}//'asc',$args->{offset}//0,$args->{hidden},$args->{kind}//'all')); }
    elsif ($op eq 'download' || $op eq 'fileinfo') {
        my $p=safe_path($args->{path}); file_error('Choose a file to download') if $p eq '';
        my $stat=path_stat($source,$p);file_error('Only regular files can be downloaded') unless $stat && $stat->{type} eq 'file';
        my $fh=open_beneath($source,$p,O_RDONLY|O_NONBLOCK,0); my @s=stat($fh); file_error('Only regular files can be downloaded') unless S_ISREG($s[2]);
        emit({ready=>JSON::PP::true,size=>0+$s[7]}); return if $op eq 'fileinfo';
        while (1) { my $n=sysread($fh,my $bytes,1024*1024); file_error('Unable to read snapshot file') unless defined($n); last unless $n; print STDOUT $bytes or last; }
    } elsif ($op eq 'archive') {
        create_archive($source,root_handle($args->{destination},$args->{destination_identity}),$args);
    } elsif ($op eq 'plan' || $op eq 'restore') {
        my $dest=root_handle($args->{destination},$args->{destination_identity});
        if ($op eq 'plan') { emit(make_plan($source,$dest,$args)); } else { restore($source,$dest,$args); }
    } else { file_error('Unknown file operation'); }
}
unless (caller) {
    $0='zfs-director file helper'; eval { main(); 1 } or do { my $error=$@||'File operation failed'; $error=~s/\s+$//; print STDERR $json->encode({error=>$error})."\n"; exit 1; }; }
1;
